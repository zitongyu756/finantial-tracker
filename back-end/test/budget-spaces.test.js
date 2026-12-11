import { expect } from 'chai';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app.js';
import User from '../models/User.js';
import BudgetSpace from '../models/BudgetSpace.js';
import RecurringPayment from '../models/RecurringPayment.js';
import PaymentOccurrence from '../models/PaymentOccurrence.js';
import { migrateAllUsers, ensurePersonalBudget } from '../utils/budgetSpaces.js';

// Run against a throwaway database, e.g.:
//   MONGODB_URI=mongodb://127.0.0.1:27017/financial-tracker-test npx mocha --exit test/budget-spaces.test.js

let seq = 0;
async function newUser() {
  seq += 1;
  const creds = { email: `space${seq}@example.com`, password: 'secret123' };
  const signup = await request(app).post('/user/signup').send({ firstName: 'Sp', lastName: `U${seq}`, username: `spaceuser${seq}`, ...creds });
  expect(signup.status, JSON.stringify(signup.body)).to.equal(201);
  const res = await request(app).post('/user/login').send(creds);
  return { token: res.body.token, id: res.body.user.id };
}

const api = (user) => ({
  get: (url) => request(app).get(url).set('Authorization', `Bearer ${user.token}`),
  post: (url, body) => request(app).post(url).set('Authorization', `Bearer ${user.token}`).send(body),
  put: (url, body) => request(app).put(url).set('Authorization', `Bearer ${user.token}`).send(body),
  del: (url) => request(app).delete(url).set('Authorization', `Bearer ${user.token}`),
});

const spaces = async (user, status = 'active') => (await api(user).get(`/api/budget-spaces?status=${status}`)).body.budgetSpaces;
const personalOf = async (user) => (await spaces(user)).find((s) => s.isDefault);
const createSpace = async (user, body) => {
  // Monthly custom budgets can no longer be created through the API; older ones still exist in the data, so seed one directly.
  if (body.type === 'monthly') {
    const doc = await BudgetSpace.create({ userId: user.id, name: body.name, type: 'monthly', categories: ['Food', 'Transportation', 'Bill', 'Subscription', 'Entertainment'].map((name) => ({ name })) });
    return (await spaces(user)).find((x) => x.id === String(doc._id));
  }
  const res = await api(user).post('/api/budget-spaces', body);
  expect(res.status, JSON.stringify(res.body)).to.equal(201);
  return res.body.budgetSpace;
};
const addTx = (user, space, over = {}) =>
  api(user).post('/api/transactions', { merchant: 'Shop', category: 'Food', amount: 10, date: '2026-12-05', ...(space ? { budgetSpaceId: space.id } : {}), ...over });
const txs = async (user, space) => (await api(user).get(`/api/transactions${space ? `?budgetSpaceId=${space.id}` : ''}`)).body;

describe('Budget spaces', function () {
  this.timeout(15000);

  before(async function () {
    await mongoose.connection.asPromise();
    if (!/test/i.test(mongoose.connection.name)) throw new Error(`Refusing to run against non-test database "${mongoose.connection.name}"`);
    await mongoose.connection.dropDatabase();
    await Promise.all([User.init(), BudgetSpace.init(), PaymentOccurrence.init(), RecurringPayment.init()]);
  });
  after(async function () {
    if (/test/i.test(mongoose.connection.name)) await mongoose.connection.dropDatabase();
  });

  describe('default Personal Budget', function () {
    it('is created automatically for a new user: monthly, default, active, with default categories', async function () {
      const user = await newUser();
      const list = await spaces(user);
      expect(list).to.have.length(1);
      expect(list[0]).to.include({ name: 'Personal Budget', type: 'monthly', isDefault: true, status: 'active' });
      const cats = (await api(user).get('/api/categories')).body.map((c) => c.name);
      expect(cats).to.deep.equal(['Food', 'Transportation', 'Bill', 'Subscription', 'Entertainment']);
      expect(await BudgetSpace.countDocuments({ userId: user.id, isDefault: true })).to.equal(1);
    });

    it('stays the default when renamed, and the name is not what identifies it', async function () {
      const user = await newUser();
      const personal = await personalOf(user);
      const res = await api(user).put(`/api/budget-spaces/${personal.id}`, { name: '  Household  ' });
      expect(res.status).to.equal(200);
      expect(res.body.budgetSpace).to.include({ name: 'Household', isDefault: true });
      // a custom budget may reuse the name "Personal Budget" without becoming the default
      const custom = await createSpace(user, { name: 'Personal Budget', type: 'monthly' });
      expect(custom.isDefault).to.equal(false);
      expect((await spaces(user)).filter((s) => s.isDefault)).to.have.length(1);
      expect((await spaces(user))[0].id).to.equal(personal.id); // the default is always listed first
    });

    it('cannot be archived or deleted, even by direct API calls, and a second default cannot be created', async function () {
      const user = await newUser();
      const personal = await personalOf(user);
      expect((await api(user).post(`/api/budget-spaces/${personal.id}/archive`)).status).to.equal(403);
      expect((await api(user).del(`/api/budget-spaces/${personal.id}`)).status).to.equal(403);
      const forged = await createSpace(user, { name: 'Sneaky', type: 'monthly', isDefault: true });
      expect(forged.isDefault).to.equal(false);
      expect(await BudgetSpace.countDocuments({ userId: user.id, isDefault: true })).to.equal(1);
      expect((await personalOf(user)).status).to.equal('active');
    });

    it('ensurePersonalBudget is safe to run concurrently (exactly one default)', async function () {
      const user = await newUser();
      await BudgetSpace.deleteMany({ userId: user.id });
      await Promise.all(Array.from({ length: 6 }, () => ensurePersonalBudget(user.id)));
      expect(await BudgetSpace.countDocuments({ userId: user.id, isDefault: true })).to.equal(1);
    });
  });

  describe('migration of existing data', function () {
    let legacy, bill, occurrence;
    before(async function () {
      // A user as it looked before budget spaces: no BudgetSpace, untagged records.
      legacy = await User.create({
        firstName: 'Old', lastName: 'Timer', username: 'legacyuser', email: 'legacy@example.com', password: 'secret123',
        budgetLimits: { monthlyLimit: 1500, categories: [{ name: 'Food', limit: 300 }] },
      });
      await User.updateOne({ _id: legacy._id }, {
        $set: { categories: [{ name: 'Food' }, { name: 'Pets' }] },
        $push: { transactions: [
          { merchant: 'A', category: 'Food', amount: 12.5, date: new Date('2026-11-03T12:00:00Z') },
          { merchant: 'B', category: 'Pets', amount: 40, date: new Date('2026-12-01T12:00:00Z') },
        ] },
      });
      bill = await RecurringPayment.create({ userId: legacy._id, name: 'rent', category: 'Bill', amount: 2800, dueDate: 1 });
      occurrence = await PaymentOccurrence.create({ userId: legacy._id, recurringPaymentId: bill._id, dueDate: '2026-12-01', name: 'rent', category: 'Bill', amount: 2800 });
      await BudgetSpace.deleteMany({ userId: legacy._id });
    });

    it('creates one Personal Budget and adopts all existing records without changing them', async function () {
      const before = await User.findById(legacy._id);
      const first = await migrateAllUsers();
      expect(first.personalBudgetsCreated).to.be.at.least(1);

      const personal = await BudgetSpace.findOne({ userId: legacy._id, isDefault: true });
      expect(personal).to.not.equal(null);
      expect(personal.categories.map((c) => c.name)).to.deep.equal(['Food', 'Pets']); // existing categories kept
      expect(personal.budgetLimits.monthlyLimit).to.equal(1500); // existing limits kept
      expect(personal.budgetLimits.categories[0]).to.include({ name: 'Food', limit: 300 });

      const after = await User.findById(legacy._id);
      expect(after.transactions).to.have.length(2);
      after.transactions.forEach((t, i) => {
        expect(String(t.budgetSpaceId)).to.equal(String(personal._id));
        expect(t.merchant).to.equal(before.transactions[i].merchant);
        expect(t.amount).to.equal(before.transactions[i].amount);
        expect(String(t._id)).to.equal(String(before.transactions[i]._id)); // same ids
      });
      expect(String((await RecurringPayment.findById(bill._id)).budgetSpaceId)).to.equal(String(personal._id));
      const occ = await PaymentOccurrence.findById(occurrence._id);
      expect(String(occ.budgetSpaceId)).to.equal(String(personal._id));
      expect(String(occ.recurringPaymentId)).to.equal(String(bill._id)); // reference still valid
    });

    it('running it again changes nothing (no duplicates)', async function () {
      const snapshot = async () => ({
        spaces: await BudgetSpace.countDocuments({ userId: legacy._id }),
        user: JSON.stringify((await User.findById(legacy._id)).transactions),
        bills: await RecurringPayment.countDocuments({ userId: legacy._id }),
        occs: await PaymentOccurrence.countDocuments({ userId: legacy._id }),
      });
      const a = await snapshot();
      const second = await migrateAllUsers();
      const third = await migrateAllUsers();
      expect(second.personalBudgetsCreated).to.equal(0);
      expect(third.personalBudgetsCreated).to.equal(0);
      expect(await snapshot()).to.deep.equal(a);
      expect(a.spaces).to.equal(1);
    });
  });

  describe('creating budgets', function () {
    let user;
    before(async function () { user = await newUser(); });

    it('creates a Project Budget that starts empty: no limit, no transactions, fresh default categories', async function () {
      const s = await createSpace(user, { name: 'Japan trip', type: 'project', startDate: '2027-03-01', endDate: '2027-03-14' });
      expect(s).to.include({ name: 'Japan trip', type: 'project', isDefault: false, status: 'active', startDate: '2027-03-01', endDate: '2027-03-14' });
      expect((await api(user).get(`/api/budget-limits?budgetSpaceId=${s.id}`)).body).to.deep.equal({ monthlyLimit: 0, categories: [], available: true });
      expect(await txs(user, s)).to.have.length(0);
      expect((await api(user).get(`/api/categories?budgetSpaceId=${s.id}`)).body).to.have.length(5);
      const sameDay = await createSpace(user, { name: 'One day', type: 'project', startDate: '2027-01-01', endDate: '2027-01-01' });
      expect(sameDay.endDate).to.equal('2027-01-01');
    });

    it('only Project Budgets can be created: a monthly type is refused and the type defaults to project', async function () {
      const monthly = await api(user).post('/api/budget-spaces', { name: 'Side hustle', type: 'monthly', startDate: '2027-01-01', endDate: '2027-02-01' });
      expect(monthly.status).to.equal(400);
      expect(monthly.body.error).to.match(/Project Budgets/);
      expect((await api(user).post('/api/budget-spaces', { name: 'Weekly', type: 'weekly', startDate: '2027-01-01', endDate: '2027-02-01' })).status).to.equal(400);
      const noType = await api(user).post('/api/budget-spaces', { name: 'No type', startDate: '2027-01-01', endDate: '2027-02-01' });
      expect(noType.status).to.equal(201);
      expect(noType.body.budgetSpace.type).to.equal('project');
      expect((await spaces(user)).filter((s) => s.type === 'monthly').map((s) => s.name)).to.deep.equal(['Personal Budget']);
    });

    it('requires both dates and validates them', async function () {
      const bad = (body) => api(user).post('/api/budget-spaces', { name: 'Trip', type: 'project', ...body });
      const missing = await bad({});
      expect(missing.status).to.equal(400);
      expect(missing.body.error).to.match(/start date and an end date are required/);
      expect((await bad({ startDate: '2027-01-01' })).status).to.equal(400);
      expect((await bad({ endDate: '2027-01-01' })).status).to.equal(400);
      expect((await bad({ startDate: '', endDate: '' })).status).to.equal(400);
      const reversed = await bad({ startDate: '2027-03-14', endDate: '2027-03-01' });
      expect(reversed.status).to.equal(400);
      expect(reversed.body.error).to.match(/end date cannot be earlier/);
      expect((await bad({ startDate: '2027-02-31', endDate: '2027-03-01' })).status).to.equal(400);
      expect((await bad({ startDate: 'tomorrow', endDate: '2027-03-01' })).status).to.equal(400);
      const base = { type: 'project', startDate: '2027-01-01', endDate: '2027-01-02' };
      expect((await api(user).post('/api/budget-spaces', { ...base, name: '' })).status).to.equal(400);
      expect((await api(user).post('/api/budget-spaces', { ...base, name: 'x'.repeat(61) })).status).to.equal(400);
    });

    it('editing a project keeps both dates required and ordered; existing data is preserved', async function () {
      const p = await createSpace(user, { name: 'Edit me', type: 'project', startDate: '2027-05-10', endDate: '2027-05-30' });
      expect((await api(user).put(`/api/budget-spaces/${p.id}`, { endDate: '2027-05-01' })).status).to.equal(400);
      expect((await api(user).put(`/api/budget-spaces/${p.id}`, { endDate: null })).status).to.equal(400);
      const ok = await api(user).put(`/api/budget-spaces/${p.id}`, { endDate: '2027-05-20', name: 'Edited' });
      expect(ok.body.budgetSpace).to.include({ name: 'Edited', startDate: '2027-05-10', endDate: '2027-05-20' });
      // a budget created before this rule (a monthly one, or a project without dates) can still be renamed
      const legacyMonthly = await createSpace(user, { name: 'Old monthly', type: 'monthly' });
      expect((await api(user).put(`/api/budget-spaces/${legacyMonthly.id}`, { name: 'Renamed old' })).body.budgetSpace).to.include({ name: 'Renamed old', type: 'monthly' });
      const legacyProject = await BudgetSpace.create({ userId: user.id, name: 'Old project', type: 'project' });
      expect((await api(user).put(`/api/budget-spaces/${legacyProject._id}`, { name: 'Renamed project' })).status).to.equal(200);
    });
  });

  describe('data isolation between budgets', function () {
    let user, personal, trip, monthly;
    before(async function () {
      user = await newUser();
      personal = await personalOf(user);
      trip = await createSpace(user, { name: 'Trip', type: 'project', startDate: '2027-03-01', endDate: '2027-03-14' });
      monthly = await createSpace(user, { name: 'Monthly 2', type: 'monthly' });
    });

    it('a transaction goes to the chosen budget (default: Personal) and only shows there', async function () {
      const a = await addTx(user, null, { merchant: 'PersonalShop' });
      const b = await addTx(user, trip, { merchant: 'Flight', amount: 450 });
      expect(a.status).to.equal(201);
      expect(b.status).to.equal(201);
      expect(String(a.body.transaction.budgetSpaceId)).to.equal(personal.id);
      expect(String(b.body.transaction.budgetSpaceId)).to.equal(trip.id);
      expect((await txs(user)).map((t) => t.merchant)).to.deep.equal(['PersonalShop']);
      expect((await txs(user, personal)).map((t) => t.merchant)).to.deep.equal(['PersonalShop']);
      expect((await txs(user, trip)).map((t) => t.merchant)).to.deep.equal(['Flight']);
      expect(await txs(user, monthly)).to.have.length(0);
    });

    it('editing and deleting affect only that budget', async function () {
      const flight = (await txs(user, trip))[0];
      const edit = await api(user).put(`/api/transactions/${flight._id}`, { amount: 500, date: '2026-10-01' });
      expect(edit.status).to.equal(200);
      expect(edit.body.transaction.amount).to.equal(500);
      expect(String(edit.body.transaction.budgetSpaceId)).to.equal(trip.id); // stays in its budget
      expect((await txs(user, personal))[0].amount).to.equal(10);
      expect((await api(user).del(`/api/transactions/${flight._id}`)).status).to.equal(200);
      expect(await txs(user, trip)).to.have.length(0);
      expect(await txs(user, personal)).to.have.length(1);
    });

    it('budget limits are independent', async function () {
      expect((await api(user).post('/api/budget-limits', { monthlyLimit: 1500, categories: [{ name: 'Food', limit: 400 }] })).status).to.equal(200);
      expect((await api(user).post('/api/budget-limits', { budgetSpaceId: trip.id, monthlyLimit: 3000, categories: [] })).status).to.equal(200);
      const get = async (s) => (await api(user).get(`/api/budget-limits${s ? `?budgetSpaceId=${s.id}` : ''}`)).body;
      expect((await get()).monthlyLimit).to.equal(1500);
      expect((await get()).categories).to.have.length(1);
      expect((await get(trip))).to.deep.equal({ monthlyLimit: 3000, categories: [], available: true });
      expect((await get(monthly)).monthlyLimit).to.equal(0);
    });

    it('categories are independent and not shared', async function () {
      expect((await api(user).post('/api/categories', { budgetSpaceId: trip.id, name: 'Hotels' })).status).to.equal(201);
      expect((await api(user).post('/api/categories', { budgetSpaceId: trip.id, name: 'Hotels' })).status).to.equal(400); // unique within a budget
      expect((await api(user).post('/api/categories', { name: 'Hotels' })).status).to.equal(201); // but fine in another budget
      const names = async (s) => (await api(user).get(`/api/categories${s ? `?budgetSpaceId=${s.id}` : ''}`)).body.map((c) => c.name);
      expect(await names(monthly)).to.not.include('Hotels');
      expect(await names(trip)).to.include('Hotels');
      // removing from the stored data of one space does not change another
      await BudgetSpace.updateOne({ _id: trip.id }, { $pull: { categories: { name: 'Food' } } });
      expect(await names(trip)).to.not.include('Food');
      expect(await names(monthly)).to.include('Food');
      expect(await names()).to.include('Food');
    });

    it('rejects a transaction for a budget that does not exist', async function () {
      expect((await addTx(user, { id: new mongoose.Types.ObjectId().toString() })).status).to.equal(404);
      expect((await addTx(user, { id: 'nope' })).status).to.equal(404); // a malformed id is just "not found"
    });
  });

  describe('fixed expenses stay in the Personal Budget', function () {
    let user, personal, trip, bill;
    before(async function () {
      user = await newUser();
      personal = await personalOf(user);
      trip = await createSpace(user, { name: 'Trip', type: 'project', startDate: '2027-03-01', endDate: '2027-03-14' });
    });

    it('a fixed expense cannot be attached to a custom budget through a modified request', async function () {
      const res = await api(user).post('/api/recurringbills', { name: 'Hostel', category: 'Bill', amount: 30, frequency: 'weekly', startDate: '2026-12-01', budgetSpaceId: trip.id });
      expect(res.status).to.equal(400);
      expect(await RecurringPayment.countDocuments({ userId: user.id })).to.equal(0);
    });

    it('is created under the Personal Budget (also with the Personal id), whichever budget is on screen', async function () {
      const res = await api(user).post('/api/recurringbills', { name: 'Rent', category: 'Bill', amount: 1800, frequency: 'monthly', startDate: '2026-12-01' });
      expect(res.status).to.equal(201);
      bill = res.body;
      expect(String(bill.budgetSpaceId)).to.equal(personal.id);
      const again = await api(user).post('/api/recurringbills', { name: 'Gym', category: 'Bill', amount: 30, startDate: '2026-12-01', budgetSpaceId: personal.id });
      expect(again.status).to.equal(201);
    });

    it('its confirmed payment transaction is a Personal Budget transaction only; payment records stay under Personal', async function () {
      const pay = await api(user).post('/api/payment-occurrences/pay', { recurringPaymentId: bill._id, dueDate: '2026-12-01', today: '2026-12-05' });
      expect(pay.status, JSON.stringify(pay.body)).to.equal(200);
      expect(String(pay.body.transaction.budgetSpaceId)).to.equal(personal.id);
      expect((await txs(user)).map((t) => t.merchant)).to.include('Rent');
      expect(await txs(user, trip)).to.have.length(0);
      const occ = await PaymentOccurrence.findOne({ recurringPaymentId: bill._id });
      expect(String(occ.budgetSpaceId)).to.equal(personal.id);
    });

    it('payment confirmation, Not Paid, undo and cancellation still work', async function () {
      const body = { recurringPaymentId: bill._id, dueDate: '2026-12-01', today: '2026-12-05' };
      expect((await api(user).post('/api/payment-occurrences/pay', body)).status).to.equal(200); // retry: still one transaction
      expect((await txs(user)).filter((t) => t.merchant === 'Rent')).to.have.length(1);
      expect((await api(user).post('/api/payment-occurrences/unpay', body)).status).to.equal(200);
      expect((await txs(user)).filter((t) => t.merchant === 'Rent')).to.have.length(0);
      expect((await api(user).post('/api/payment-occurrences/not-paid', body)).body.occurrence.dismissedOn).to.equal('2026-12-05');
      expect((await api(user).del(`/api/recurringbills/${bill._id}?today=2026-12-05`)).status).to.equal(200);
    });

    it('a transaction from a custom budget cannot be linked to a savings goal', async function () {
      const goal = await api(user).post('/goals', { userId: user.id, name: 'Car', targetAmount: 1000, frequency: 'monthly' });
      expect(goal.status, JSON.stringify(goal.body)).to.be.oneOf([200, 201]);
      const goalId = (goal.body.goal || goal.body)._id || goal.body.goals?.slice(-1)[0]._id;
      const custom = (await addTx(user, trip, { merchant: 'Souvenir' })).body.transaction;
      const personalTx = (await addTx(user, null, { merchant: 'Salary save' })).body.transaction;
      expect((await api(user).post(`/goals/${goalId}/transactions`, { userId: user.id, transactionId: custom._id, amount: 5 })).status).to.equal(400);
      expect((await api(user).post(`/goals/${goalId}/transactions`, { userId: user.id, transactionId: personalTx._id, amount: 5 })).status).to.equal(200);
    });
  });

  describe('archive, restore and delete', function () {
    let user, space;
    beforeEach(async function () {
      user = await newUser();
      space = await createSpace(user, { name: 'Reno', type: 'project', startDate: '2027-02-01', endDate: '2027-06-30' });
      await addTx(user, space, { merchant: 'Paint', amount: 80 });
      await api(user).post('/api/budget-limits', { budgetSpaceId: space.id, monthlyLimit: 5000, categories: [] });
    });

    it('archiving removes it from the active list, keeps everything, and makes it read-only', async function () {
      expect((await api(user).post(`/api/budget-spaces/${space.id}/archive`)).status).to.equal(200);
      expect((await spaces(user)).map((s) => s.name)).to.not.include('Reno');
      expect((await spaces(user, 'archived')).map((s) => s.name)).to.deep.equal(['Reno']);
      // data is preserved and still readable
      expect((await txs(user, space)).map((t) => t.merchant)).to.deep.equal(['Paint']);
      expect((await api(user).get(`/api/budget-limits?budgetSpaceId=${space.id}`)).body.monthlyLimit).to.equal(5000);
      // ...but not writable
      const tx = (await txs(user, space))[0];
      expect((await addTx(user, space)).status).to.equal(403);
      expect((await api(user).put(`/api/transactions/${tx._id}`, { amount: 1 })).status).to.equal(403);
      expect((await api(user).del(`/api/transactions/${tx._id}`)).status).to.equal(403);
      expect((await api(user).post('/api/budget-limits', { budgetSpaceId: space.id, monthlyLimit: 1, categories: [] })).status).to.equal(403);
      expect((await api(user).post('/api/categories', { budgetSpaceId: space.id, name: 'New' })).status).to.equal(403);
      expect((await api(user).put(`/api/budget-spaces/${space.id}`, { name: 'Renamed' })).status).to.equal(403);
      expect((await txs(user, space))[0].amount).to.equal(80);
    });

    it('restoring makes it active and editable again, with all its data', async function () {
      await api(user).post(`/api/budget-spaces/${space.id}/archive`);
      expect((await api(user).post(`/api/budget-spaces/${space.id}/restore`)).status).to.equal(200);
      expect((await spaces(user)).map((s) => s.name)).to.include('Reno');
      expect((await spaces(user, 'archived'))).to.have.length(0);
      expect((await addTx(user, space, { merchant: 'Tiles' })).status).to.equal(201);
      expect(await txs(user, space)).to.have.length(2);
    });

    it('rename works, and archiving twice is harmless', async function () {
      expect((await api(user).put(`/api/budget-spaces/${space.id}`, { name: 'Kitchen' })).body.budgetSpace.name).to.equal('Kitchen');
      await api(user).post(`/api/budget-spaces/${space.id}/archive`);
      expect((await api(user).post(`/api/budget-spaces/${space.id}/archive`)).status).to.equal(200);
    });

    it('permanent deletion removes the budget with its transactions, categories and limits only', async function () {
      const other = await createSpace(user, { name: 'Other', type: 'monthly' });
      await addTx(user, other, { merchant: 'Keep me' });
      await addTx(user, null, { merchant: 'Personal keep' });
      const res = await api(user).del(`/api/budget-spaces/${space.id}`);
      expect(res.status).to.equal(200);
      expect(res.body.removedTransactions).to.equal(1);
      expect(await BudgetSpace.findById(space.id)).to.equal(null);
      expect((await api(user).get(`/api/transactions?budgetSpaceId=${space.id}`)).status).to.equal(404);
      const remaining = (await User.findById(user.id)).transactions.map((t) => t.merchant).sort();
      expect(remaining).to.deep.equal(['Keep me', 'Personal keep']);
      expect((await api(user).del(`/api/budget-spaces/${space.id}`)).status).to.equal(404); // retry is a clean "not found"
    });

    it('an archived budget can be deleted permanently too', async function () {
      await api(user).post(`/api/budget-spaces/${space.id}/archive`);
      expect((await api(user).del(`/api/budget-spaces/${space.id}`)).status).to.equal(200);
      expect(await spaces(user, 'all')).to.have.length(1); // only the Personal Budget is left
    });
  });

  describe('authorization between users', function () {
    let alice, bob, aliceTrip, aliceTx;
    before(async function () {
      alice = await newUser();
      bob = await newUser();
      aliceTrip = await createSpace(alice, { name: 'Alice trip', type: 'project', startDate: '2027-03-01', endDate: '2027-03-14' });
      aliceTx = (await addTx(alice, aliceTrip, { merchant: 'Alice flight' })).body.transaction;
    });

    it('cannot read, write, archive, rename or delete another user\'s budget; it looks like a missing budget', async function () {
      expect((await api(bob).get(`/api/transactions?budgetSpaceId=${aliceTrip.id}`)).status).to.equal(404);
      expect((await addTx(bob, aliceTrip)).status).to.equal(404);
      expect((await api(bob).get(`/api/budget-limits?budgetSpaceId=${aliceTrip.id}`)).status).to.equal(404);
      expect((await api(bob).post('/api/budget-limits', { budgetSpaceId: aliceTrip.id, monthlyLimit: 1, categories: [] })).status).to.equal(404);
      expect((await api(bob).get(`/api/categories?budgetSpaceId=${aliceTrip.id}`)).status).to.equal(404);
      expect((await api(bob).post('/api/categories', { budgetSpaceId: aliceTrip.id, name: 'X' })).status).to.equal(404);
      expect((await api(bob).put(`/api/budget-spaces/${aliceTrip.id}`, { name: 'Hacked' })).status).to.equal(404);
      expect((await api(bob).post(`/api/budget-spaces/${aliceTrip.id}/archive`)).status).to.equal(404);
      expect((await api(bob).post(`/api/budget-spaces/${aliceTrip.id}/restore`)).status).to.equal(404);
      expect((await api(bob).del(`/api/budget-spaces/${aliceTrip.id}`)).status).to.equal(404);
      expect((await spaces(bob)).map((s) => s.name)).to.deep.equal(['Personal Budget']);
      expect((await BudgetSpace.findById(aliceTrip.id)).name).to.equal('Alice trip');
    });

    it('cannot edit or delete another user\'s transactions, even when sending their user id', async function () {
      expect((await api(bob).put(`/api/transactions/${aliceTx._id}`, { userId: alice.id, amount: 1 })).status).to.equal(404);
      expect((await request(app).delete(`/api/transactions/${aliceTx._id}`).set('Authorization', `Bearer ${bob.token}`).send({ userId: alice.id })).status).to.equal(404);
      expect((await request(app).delete(`/api/transactions/${aliceTx._id}`).send({ userId: alice.id })).status).to.equal(401); // login required
      expect((await txs(alice, aliceTrip))[0].amount).to.equal(10);
    });

    it('cannot read another user\'s data by passing their user id', async function () {
      expect(await txs(bob)).to.have.length(0);
      expect((await api(bob).get(`/api/transactions?userId=${alice.id}`)).body).to.have.length(0);
      expect((await api(bob).get(`/api/budget-spaces`)).body.budgetSpaces).to.have.length(1);
    });

    it('requires a login for budget spaces', async function () {
      expect((await request(app).get('/api/budget-spaces')).status).to.equal(401);
      expect((await request(app).post('/api/budget-spaces').send({ name: 'x', type: 'monthly' })).status).to.equal(401);
    });
  });
});
