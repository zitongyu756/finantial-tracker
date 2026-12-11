import { expect } from 'chai';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app.js';
import User from '../models/User.js';
import BudgetSpace from '../models/BudgetSpace.js';
import RecurringPayment from '../models/RecurringPayment.js';
import PaymentOccurrence from '../models/PaymentOccurrence.js';

// MONGODB_URI=mongodb://127.0.0.1:27017/financial-tracker-test npx mocha --exit test/historical-spending.test.js
// "Today" is always passed explicitly, so month changes are simulated without touching the clock.
let seq = 0;
async function newUser() {
  seq += 1;
  const creds = { email: `hist${seq}@example.com`, password: 'secret123' };
  await request(app).post('/user/signup').send({ firstName: 'H', lastName: `U${seq}`, username: `histuser${seq}`, ...creds });
  const res = await request(app).post('/user/login').send(creds);
  return { token: res.body.token, id: res.body.user.id };
}
const api = (u) => ({
  get: (url) => request(app).get(url).set('Authorization', `Bearer ${u.token}`),
  post: (url, b) => request(app).post(url).set('Authorization', `Bearer ${u.token}`).send(b),
  put: (url, b) => request(app).put(url).set('Authorization', `Bearer ${u.token}`).send(b),
  del: (url) => request(app).delete(url).set('Authorization', `Bearer ${u.token}`),
});
const limits = async (u, month, today) => (await api(u).get(`/api/budget-limits?today=${today}${month ? `&month=${month}` : ''}`)).body;
const setLimits = (u, today, monthlyLimit, categories = []) => api(u).post('/api/budget-limits', { today, monthlyLimit, categories });
const list = async (u, today, year, month) => (await api(u).get(`/api/payment-occurrences?year=${year}&month=${month}&today=${today}`)).body.occurrences;
const txs = async (u) => (await api(u).get('/api/transactions')).body;

describe('Historical spending', function () {
  this.timeout(15000);
  before(async function () {
    await mongoose.connection.asPromise();
    if (!/test/i.test(mongoose.connection.name)) throw new Error('Refusing to run on a non-test database');
    await mongoose.connection.dropDatabase();
    await Promise.all([User.init(), BudgetSpace.init(), RecurringPayment.init(), PaymentOccurrence.init()]);
  });
  after(async function () { if (/test/i.test(mongoose.connection.name)) await mongoose.connection.dropDatabase(); });

  describe('budget limits are versioned by month', function () {
    it('a later change never rewrites an earlier month; months before the first record are "not recorded"', async function () {
      const u = await newUser();
      expect((await setLimits(u, '2026-10-05', 1000, [{ name: 'Food', limit: 200 }])).status).to.equal(200);
      expect((await setLimits(u, '2026-11-03', 1500, [{ name: 'Food', limit: 300 }, { name: 'Fun', limit: 50 }])).status).to.equal(200);
      expect((await setLimits(u, '2026-12-02', 2000, [{ name: 'Food', limit: 400 }])).status).to.equal(200);

      const at = async (m) => limits(u, m, '2026-12-10');
      expect(await at('2026-09')).to.deep.equal({ monthlyLimit: 0, categories: [], available: false, month: '2026-09' }); // before any record: not invented
      expect((await at('2026-10')).monthlyLimit).to.equal(1000);
      expect((await at('2026-10')).categories).to.deep.equal([{ name: 'Food', limit: 200 }]);
      expect((await at('2026-11')).monthlyLimit).to.equal(1500);
      expect((await at('2026-11')).categories.map((c) => c.name)).to.deep.equal(['Food', 'Fun']);
      expect(await limits(u, null, '2026-12-10')).to.deep.include({ monthlyLimit: 2000, available: true }); // current month = latest
    });

    it('editing within the same month replaces that month only; a month with no change inherits the previous limits', async function () {
      const u = await newUser();
      await setLimits(u, '2026-10-05', 1000);
      await setLimits(u, '2026-10-20', 1200); // same month
      await setLimits(u, '2026-12-01', 3000);
      expect((await limits(u, '2026-10', '2026-12-10')).monthlyLimit).to.equal(1200);
      expect((await limits(u, '2026-11', '2026-12-10')).monthlyLimit).to.equal(1200); // November: unchanged since October
      expect((await limits(u, '2026-12', '2026-12-10')).monthlyLimit).to.equal(3000);
    });

    it('limits saved before history existed count from the first month they are seen, not backwards', async function () {
      const u = await newUser();
      const space = await BudgetSpace.findOne({ userId: u.id, isDefault: true });
      await BudgetSpace.updateOne({ _id: space._id }, { $set: { 'budgetLimits.monthlyLimit': 2000, limitHistory: [] } }); // legacy state
      expect((await limits(u, null, '2026-12-10')).monthlyLimit).to.equal(2000);
      expect((await limits(u, '2026-11', '2026-12-10')).available).to.equal(false);
      await setLimits(u, '2027-01-04', 2500);
      expect((await limits(u, '2026-12', '2027-01-10')).monthlyLimit).to.equal(2000); // the old limit kept for the month it was first seen
      expect((await limits(u, '2027-01', '2027-02-01')).monthlyLimit).to.equal(2500);
    });

    it('is isolated per budget and validated', async function () {
      const u = await newUser();
      const trip = (await api(u).post('/api/budget-spaces', { name: 'Trip', type: 'project', startDate: '2027-01-01', endDate: '2027-01-10' })).body.budgetSpace;
      await setLimits(u, '2026-12-01', 500);
      await api(u).post('/api/budget-limits', { budgetSpaceId: trip.id, today: '2026-12-01', monthlyLimit: 9000, categories: [] });
      expect((await limits(u, null, '2026-12-10')).monthlyLimit).to.equal(500);
      expect((await api(u).get(`/api/budget-limits?budgetSpaceId=${trip.id}&today=2026-12-10`)).body.monthlyLimit).to.equal(9000);
      expect((await api(u).get('/api/budget-limits?month=2026-13')).status).to.equal(400);
    });
  });

  describe('fixed expense history', function () {
    const bill = async (u, b) => (await api(u).post('/api/recurringbills', { category: 'Bill', today: b.created || b.startDate, ...b })).body; // created in its start month unless `created` is given

    it('past months keep their payments, amounts and statuses after the expense is edited', async function () {
      const u = await newUser();
      const b = await bill(u, { name: 'Gym', amount: 40, frequency: 'monthly', startDate: '2026-10-05' });
      await api(u).post('/api/payment-occurrences/pay', { recurringPaymentId: b._id, dueDate: '2026-10-05', today: '2026-10-06' });
      // December: the price goes up and the bill moves to weekly
      const edit = await api(u).put(`/api/recurringbills/${b._id}?today=2026-12-02`, { amount: 60, frequency: 'weekly', startDate: '2026-12-01' });
      expect(edit.status).to.equal(200);

      const oct = await list(u, '2026-12-10', 2026, 10);
      expect(oct.map((o) => [o.dueDate, o.amount, o.status])).to.deep.equal([['2026-10-05', 40, 'paid']]);
      const nov = await list(u, '2026-12-10', 2026, 11);
      expect(nov.map((o) => [o.dueDate, o.amount, o.status, o.name])).to.deep.equal([['2026-11-05', 40, 'unpaid', 'Gym']]); // old schedule and price, unpaid
      const dec = await list(u, '2026-12-10', 2026, 12);
      expect(dec.map((o) => [o.dueDate, o.amount])).to.deep.equal([['2026-12-01', 60], ['2026-12-08', 60], ['2026-12-15', 60], ['2026-12-22', 60], ['2026-12-29', 60]]);
    });

    it('the new schedule does not invent payments in earlier months', async function () {
      const u = await newUser();
      const b = await bill(u, { name: 'Insurance', amount: 500, frequency: 'annually', startDate: '2026-03-15' });
      await api(u).put(`/api/recurringbills/${b._id}?today=2026-12-02`, { frequency: 'weekly', startDate: '2026-06-01' });
      expect((await list(u, '2026-12-10', 2026, 7)).map((o) => o.dueDate)).to.deep.equal([]); // July: the annual bill had nothing due; no weekly dates are made up
      expect((await list(u, '2026-12-10', 2026, 3)).map((o) => [o.dueDate, o.amount])).to.deep.equal([['2026-03-15', 500]]);
    });

    it('an expense created in December never appears in November or earlier, whatever its start date', async function () {
      const u = await newUser();
      const dec = await bill(u, { name: 'NewBill', amount: 20, frequency: 'weekly', startDate: '2026-09-01', created: '2026-12-10' }); // start date backdated
      const month = async (y, m) => (await api(u).get(`/api/recurringbills?year=${y}&month=${m}&today=2026-12-11`)).body;
      expect((await month(2026, 11)).map((b) => b.name)).to.deep.equal([]);
      expect((await month(2026, 9)).map((b) => b.name)).to.deep.equal([]);
      expect(await list(u, '2026-12-11', 2026, 11)).to.have.length(0);
      expect((await month(2026, 12)).map((b) => b.name)).to.deep.equal(['NewBill']);
      expect((await list(u, '2026-12-11', 2026, 12)).length).to.be.greaterThan(0);
      expect((await api(u).post('/api/payment-occurrences/pay', { recurringPaymentId: dec._id, dueDate: '2026-11-03', today: '2026-12-11' })).status).to.equal(400);
      // an invalid unpaid record from before it existed is not shown either; no occurrences are generated for earlier months
      await PaymentOccurrence.create({ userId: u.id, recurringPaymentId: dec._id, dueDate: '2026-11-03', name: 'NewBill', category: 'Bill', amount: 20, status: 'unpaid' });
      expect(await list(u, '2026-12-11', 2026, 11)).to.have.length(0);
    });

    it('deleting an expense keeps earlier months (paid and unpaid) and their transactions', async function () {
      const u = await newUser();
      const b = await bill(u, { name: 'Phone', amount: 30, frequency: 'monthly', startDate: '2026-09-10' });
      await api(u).post('/api/payment-occurrences/pay', { recurringPaymentId: b._id, dueDate: '2026-09-10', today: '2026-09-11' });
      expect((await api(u).del(`/api/recurringbills/${b._id}?today=2026-12-10`)).status).to.equal(200);
      expect(await RecurringPayment.findById(b._id)).to.equal(null);
      const sep = await list(u, '2026-12-11', 2026, 9);
      const oct = await list(u, '2026-12-11', 2026, 10);
      expect(sep.map((o) => [o.status, o.canceled, o.amount])).to.deep.equal([['paid', true, 30]]);
      expect(oct.map((o) => [o.dueDate, o.status, o.amount, o.name])).to.deep.equal([['2026-10-10', 'unpaid', 30, 'Phone']]);
      expect((await list(u, '2026-12-11', 2026, 12))).to.have.length(0); // nothing is left to pay this month
      expect((await txs(u)).filter((t) => t.merchant === 'Phone')).to.have.length(1);
    });

    it('a historical payment can be confirmed once (no duplicates), lands in its own month, and can be undone', async function () {
      const u = await newUser();
      const b = await bill(u, { name: 'Rent', amount: 1800, frequency: 'monthly', startDate: '2026-10-01' });
      const body = { recurringPaymentId: b._id, dueDate: '2026-11-01', today: '2026-12-10' };
      const first = await api(u).post('/api/payment-occurrences/pay', body);
      expect(first.status, JSON.stringify(first.body)).to.equal(200);
      expect(first.body.transaction.date).to.equal('2026-11-01T12:00:00.000Z');
      for (let i = 0; i < 3; i += 1) await api(u).post('/api/payment-occurrences/pay', body); // retries
      await Promise.all(Array.from({ length: 5 }, () => api(u).post('/api/payment-occurrences/pay', body)));
      expect((await txs(u)).filter((t) => t.merchant === 'Rent')).to.have.length(1);
      expect((await list(u, '2026-12-10', 2026, 11))[0]).to.include({ status: 'paid', dueDate: '2026-11-01' });
      expect((await list(u, '2026-12-10', 2026, 10))[0].status).to.equal('unpaid'); // October untouched

      const undo = await api(u).post('/api/payment-occurrences/unpay', { ...body });
      expect(undo.status).to.equal(200);
      expect(undo.body.occurrence.status).to.equal('unpaid');
      expect((await txs(u)).filter((t) => t.merchant === 'Rent')).to.have.length(0);
    });

    it('a historical payment is paid at its saved amount, even if the price changed later or the expense was removed', async function () {
      const u = await newUser();
      const b = await bill(u, { name: 'Water', amount: 40, frequency: 'monthly', startDate: '2026-09-02' });
      await api(u).put(`/api/recurringbills/${b._id}?today=2026-12-02`, { amount: 99 }); // price rises in December
      const pay = await api(u).post('/api/payment-occurrences/pay', { recurringPaymentId: b._id, dueDate: '2026-10-02', today: '2026-12-10' });
      expect(pay.body.transaction.amount).to.equal(40);
      await api(u).del(`/api/recurringbills/${b._id}?today=2026-12-10`);
      const late = await api(u).post('/api/payment-occurrences/pay', { recurringPaymentId: b._id, dueDate: '2026-11-02', today: '2026-12-11' }); // expense is gone, record remains
      expect(late.status, JSON.stringify(late.body)).to.equal(200);
      expect(late.body.transaction.amount).to.equal(40);
      expect((await api(u).post('/api/payment-occurrences/pay', { recurringPaymentId: b._id, dueDate: '2026-12-02', today: '2026-12-11' })).status).to.equal(404); // current month: removed for good
    });

    it('cannot confirm a payment that is not due yet or another user\'s history', async function () {
      const u = await newUser(); const other = await newUser();
      const b = await bill(u, { name: 'Later', amount: 5, frequency: 'monthly', startDate: '2027-02-01' });
      expect((await api(u).post('/api/payment-occurrences/pay', { recurringPaymentId: b._id, dueDate: '2027-02-01', today: '2026-12-10' })).status).to.equal(400);
      const old = await bill(u, { name: 'Old', amount: 5, frequency: 'monthly', startDate: '2026-09-01' });
      expect((await api(other).post('/api/payment-occurrences/pay', { recurringPaymentId: old._id, dueDate: '2026-10-01', today: '2026-12-10' })).status).to.equal(404);
      expect(await list(other, '2026-12-10', 2026, 10)).to.have.length(0);
    });
  });
});
