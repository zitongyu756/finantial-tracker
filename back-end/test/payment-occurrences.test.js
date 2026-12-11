import { expect } from 'chai';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app.js';
import User from '../models/User.js';
import RecurringPayment from '../models/RecurringPayment.js';
import PaymentOccurrence from '../models/PaymentOccurrence.js';
import { syncDueOccurrences } from '../utils/paymentOccurrences.js';

// Run against a throwaway database, e.g.:
//   MONGODB_URI=mongodb://127.0.0.1:27017/financial-tracker-test npx mocha --exit test/payment-occurrences.test.js
//
// "Today" is always passed explicitly, so every date scenario is deterministic (no clock changes).

const DEC = (d) => `2026-12-${String(d).padStart(2, '0')}`;
let seq = 0;

async function newUser() {
  seq += 1;
  const creds = { email: `pay${seq}@example.com`, password: 'secret123' };
  await request(app).post('/user/signup').send({ firstName: 'Pay', lastName: `U${seq}`, username: `payuser${seq}`, ...creds });
  const res = await request(app).post('/user/login').send(creds);
  return { token: res.body.token, id: res.body.user.id };
}

const authed = (user) => ({
  get: (url) => request(app).get(url).set('Authorization', `Bearer ${user.token}`),
  post: (url, body) => request(app).post(url).set('Authorization', `Bearer ${user.token}`).send(body),
  del: (url) => request(app).delete(url).set('Authorization', `Bearer ${user.token}`),
});

async function addBill(user, bill) {
  const res = await authed(user).post('/api/recurringbills', { category: 'Bill', amount: 100, ...bill });
  expect(res.status, JSON.stringify(res.body)).to.equal(201);
  return res.body;
}

const list = async (user, today, year = 2026, month = 12) => {
  const res = await authed(user).get(`/api/payment-occurrences?year=${year}&month=${month}&today=${today}`);
  expect(res.status, JSON.stringify(res.body)).to.equal(200);
  return res.body.occurrences;
};
const pay = (user, bill, dueDate, today) => authed(user).post('/api/payment-occurrences/pay', { recurringPaymentId: bill._id, dueDate, today });
const notPaid = (user, bill, dueDate, today) => authed(user).post('/api/payment-occurrences/not-paid', { recurringPaymentId: bill._id, dueDate, today });
const unpay = (user, bill, dueDate) => authed(user).post('/api/payment-occurrences/unpay', { recurringPaymentId: bill._id, dueDate });
const transactionsOf = async (user) => (await User.findById(user.id)).transactions;

describe('Fixed expense payment confirmation', function () {
  this.timeout(10000);

  before(async function () {
    await mongoose.connection.asPromise();
    if (!/test/i.test(mongoose.connection.name)) {
      throw new Error(`Refusing to run against non-test database "${mongoose.connection.name}"`);
    }
    await mongoose.connection.dropDatabase();
    await Promise.all([User.init(), PaymentOccurrence.init(), RecurringPayment.init()]);
  });

  after(async function () {
    if (/test/i.test(mongoose.connection.name)) await mongoose.connection.dropDatabase();
  });

  describe('lifecycle', function () {
    let user, bill;
    before(async function () {
      user = await newUser();
      bill = await addBill(user, { name: 'Car Insurance', amount: 560, frequency: 'monthly', startDate: DEC(10) });
    });

    it('a future payment cannot be confirmed and creates nothing', async function () {
      const res = await pay(user, bill, DEC(10), DEC(9));
      expect(res.status).to.equal(400);
      expect(res.body.error).to.match(/not due yet/);
      expect(await transactionsOf(user)).to.have.length(0);
      const [occ] = await list(user, DEC(9));
      expect(occ).to.include({ dueDate: DEC(10), status: 'unpaid' });
    });

    it('rejects a date that is not on the expense\'s schedule', async function () {
      const res = await pay(user, bill, DEC(11), DEC(20));
      expect(res.status).to.equal(400);
      expect(res.body.error).to.match(/not a scheduled payment/);
    });

    it('"Not Paid" stores the dismissal date, keeps it unpaid and creates no transaction', async function () {
      const res = await notPaid(user, bill, DEC(10), DEC(10));
      expect(res.status).to.equal(200);
      expect(res.body.occurrence).to.include({ status: 'unpaid', dismissedOn: DEC(10) });
      expect(await transactionsOf(user)).to.have.length(0);
      // still dismissed after "restarting" (a fresh read), and the stored date lets the client
      // show it again the next day
      expect((await list(user, DEC(10)))[0].dismissedOn).to.equal(DEC(10));
      expect((await list(user, DEC(11)))[0]).to.include({ status: 'unpaid', dismissedOn: DEC(10) });
    });

    it('"Paid" creates exactly one linked fixed-expense transaction', async function () {
      const res = await pay(user, bill, DEC(10), DEC(12)); // paid late: overdue payments can still be confirmed
      expect(res.status, JSON.stringify(res.body)).to.equal(200);
      const { occurrence, transaction } = res.body;
      expect(occurrence).to.include({ status: 'paid', amount: 560, dueDate: DEC(10) });
      expect(occurrence.dismissedOn).to.equal(null);
      expect(occurrence.paidAt).to.be.a('string');
      expect(transaction).to.include({ merchant: 'Car Insurance', category: 'Bill', amount: 560 });
      expect(transaction.date).to.equal('2026-12-10T12:00:00.000Z');
      expect(String(transaction.recurringPaymentId)).to.equal(bill._id);
      expect(transaction._id).to.equal(occurrence.occurrenceId); // deterministic link
      expect(await transactionsOf(user)).to.have.length(1);
    });

    it('repeating the request never duplicates the transaction', async function () {
      for (let i = 0; i < 3; i += 1) expect((await pay(user, bill, DEC(10), DEC(12))).status).to.equal(200);
      expect(await transactionsOf(user)).to.have.length(1);
      expect(await PaymentOccurrence.countDocuments({ recurringPaymentId: bill._id })).to.equal(1);
    });

    it('"Not Paid" on an already paid payment changes nothing', async function () {
      const res = await notPaid(user, bill, DEC(10), DEC(12));
      expect(res.body.occurrence.status).to.equal('paid');
      expect(await transactionsOf(user)).to.have.length(1);
    });

    it('undo removes exactly that transaction, restores unpaid and clears the dismissal', async function () {
      // unrelated transactions that must survive the undo
      const manual = await authed(user).post('/api/transactions', { userId: user.id, merchant: 'Lunch', category: 'Food', amount: 12, date: DEC(10) });
      expect(manual.status).to.equal(201);
      const other = await addBill(user, { name: 'Gym', amount: 30, frequency: 'monthly', startDate: DEC(5) });
      await pay(user, other, DEC(5), DEC(12));
      expect(await transactionsOf(user)).to.have.length(3);

      const res = await unpay(user, bill, DEC(10));
      expect(res.status).to.equal(200);
      expect(res.body.occurrence).to.include({ status: 'unpaid', dismissedOn: null, paidAt: null });
      const remaining = (await transactionsOf(user)).map((t) => t.merchant).sort();
      expect(remaining).to.deep.equal(['Gym', 'Lunch']);

      expect((await unpay(user, bill, DEC(10))).status).to.equal(200); // idempotent
      expect(await transactionsOf(user)).to.have.length(2);
    });

    it('can be paid again after an undo (new, single transaction)', async function () {
      await pay(user, bill, DEC(10), DEC(12));
      expect((await transactionsOf(user)).filter((t) => t.merchant === 'Car Insurance')).to.have.length(1);
    });
  });

  describe('concurrency and failure recovery', function () {
    let user, bill;
    before(async function () {
      user = await newUser();
      bill = await addBill(user, { name: 'Rent', amount: 1800, frequency: 'monthly', startDate: DEC(1) });
    });

    it('simultaneous "Paid" requests still create one transaction', async function () {
      const results = await Promise.all(Array.from({ length: 8 }, () => pay(user, bill, DEC(1), DEC(5))));
      results.forEach((r) => expect(r.status, JSON.stringify(r.body)).to.equal(200));
      expect(await transactionsOf(user)).to.have.length(1);
      expect(await PaymentOccurrence.countDocuments({ recurringPaymentId: bill._id })).to.equal(1);
    });

    it('repairs "transaction recorded, status not updated" (a request that died between its two steps)', async function () {
      await unpay(user, bill, DEC(1));
      const occ = await PaymentOccurrence.findOne({ recurringPaymentId: bill._id, dueDate: DEC(1) });
      await User.updateOne({ _id: user.id }, { $push: { transactions: { _id: occ._id, merchant: 'Rent', category: 'Bill', amount: 1800, date: new Date('2026-12-01T12:00:00Z'), recurringPaymentId: bill._id } } });
      expect((await PaymentOccurrence.findById(occ._id)).status).to.equal('unpaid'); // half-done

      const [row] = await list(user, DEC(5));
      expect(row.status).to.equal('paid');
      expect(await transactionsOf(user)).to.have.length(1); // no duplicate
      expect((await PaymentOccurrence.findById(occ._id)).status).to.equal('paid'); // persisted
    });

    it('repairs "status paid, transaction already removed"', async function () {
      const occ = await PaymentOccurrence.findOne({ recurringPaymentId: bill._id, dueDate: DEC(1) });
      await User.updateOne({ _id: user.id }, { $pull: { transactions: { _id: occ._id } } });
      const [row] = await list(user, DEC(5));
      expect(row.status).to.equal('unpaid');
      expect(await transactionsOf(user)).to.have.length(0);
    });

    it('if the user deletes the generated transaction elsewhere, the payment becomes unpaid again', async function () {
      await pay(user, bill, DEC(1), DEC(5));
      const tx = (await transactionsOf(user))[0];
      await authed(user).del(`/api/transactions/${tx._id}`).send({ userId: user.id });
      expect((await list(user, DEC(5)))[0].status).to.equal('unpaid');
    });
  });

  describe('every payment is independent', function () {
    it('weekly: confirming one of five leaves the other four unpaid', async function () {
      const user = await newUser();
      const bill = await addBill(user, { name: 'Cleaning', amount: 50, frequency: 'weekly', startDate: DEC(2) });
      let rows = await list(user, DEC(20));
      expect(rows.map((r) => r.dueDate)).to.deep.equal([DEC(2), DEC(9), DEC(16), DEC(23), DEC(30)]);

      await pay(user, bill, DEC(9), DEC(20));
      rows = await list(user, DEC(20));
      expect(rows.filter((r) => r.status === 'paid').map((r) => r.dueDate)).to.deep.equal([DEC(9)]);
      expect(rows.filter((r) => r.status === 'unpaid')).to.have.length(4);
      expect(await transactionsOf(user)).to.have.length(1);

      await pay(user, bill, DEC(16), DEC(20));
      expect((await list(user, DEC(20))).filter((r) => r.status === 'paid').map((r) => r.dueDate)).to.deep.equal([DEC(9), DEC(16)]);
      await unpay(user, bill, DEC(9));
      expect((await list(user, DEC(20))).filter((r) => r.status === 'paid').map((r) => r.dueDate)).to.deep.equal([DEC(16)]);
      expect(await transactionsOf(user)).to.have.length(1);
      expect((await pay(user, bill, DEC(23), DEC(20))).status).to.equal(400); // still in the future
    });

    it('daily: each day is its own payment', async function () {
      const user = await newUser();
      const bill = await addBill(user, { name: 'Coffee', amount: 3, frequency: 'daily', startDate: DEC(1) });
      await pay(user, bill, DEC(3), DEC(5));
      const rows = (await list(user, DEC(5))).filter((r) => r.dueDate <= DEC(5));
      expect(rows.map((r) => r.status)).to.deep.equal(['unpaid', 'unpaid', 'paid', 'unpaid', 'unpaid']);
      expect(await transactionsOf(user)).to.have.length(1);
    });

    it('legacy expenses (day of month only, no frequency) work the same way', async function () {
      const user = await newUser();
      const res = await authed(user).post('/api/recurringbills', { name: 'OldPhone', category: 'Bill', amount: 40, dueDate: 15 });
      expect(res.status).to.equal(201);
      expect(res.body.startDate).to.equal(undefined);
      expect((await pay(user, res.body, DEC(15), DEC(15))).status).to.equal(200);
      expect(await transactionsOf(user)).to.have.length(1);
    });
  });

  describe('cancelling an expense', function () {
    it('deletes it and its unpaid payments from this month on; keeps paid history and older records', async function () {
      const user = await newUser();
      const bill = await addBill(user, { name: 'Cleaning', amount: 50, frequency: 'weekly', startDate: DEC(2) });
      await pay(user, bill, DEC(2), DEC(10)); // paid, must survive
      await notPaid(user, bill, DEC(9), DEC(10)); // unpaid + dismissed, current month
      await PaymentOccurrence.create({ userId: user.id, recurringPaymentId: bill._id, dueDate: '2026-11-25', name: 'Cleaning', category: 'Bill', amount: 50, status: 'unpaid' }); // November history

      const res = await authed(user).del(`/api/recurringbills/${bill._id}?today=${DEC(10)}`);
      expect(res.status).to.equal(200);
      expect(await RecurringPayment.findById(bill._id)).to.equal(null); // really deleted, in the database

      expect(await PaymentOccurrence.find({ recurringPaymentId: bill._id, dueDate: { $gte: DEC(1) }, status: 'unpaid' })).to.have.length(0);
      expect(await PaymentOccurrence.countDocuments({ recurringPaymentId: bill._id, status: 'paid' })).to.equal(1);
      expect(await PaymentOccurrence.countDocuments({ recurringPaymentId: bill._id, dueDate: '2026-11-25' })).to.equal(1);

      const txs = await transactionsOf(user);
      expect(txs).to.have.length(1);
      expect(txs[0].merchant).to.equal('Cleaning');

      const rows = await list(user, DEC(10));
      expect(rows).to.have.length(1); // only the paid history; unpaid / future payments are gone from the plan
      expect(rows[0]).to.include({ dueDate: DEC(2), status: 'paid', canceled: true });
      expect((await pay(user, bill, DEC(9), DEC(10))).status).to.equal(404); // no more payments
      expect((await authed(user).get('/api/recurringbills')).body).to.have.length(0);
    });
  });

  describe('month rollover and the scheduler', function () {
    it('only the requested month is listed; last month\'s unpaid records are kept, not paid or carried over', async function () {
      const user = await newUser();
      const bill = await addBill(user, { name: 'Internet', amount: 70, frequency: 'monthly', startDate: DEC(5) });
      expect((await list(user, DEC(20)))[0].status).to.equal('unpaid'); // December: due 5th, overdue, unpaid

      const jan = await list(user, '2027-01-02', 2027, 1);
      expect(jan.map((r) => r.dueDate)).to.deep.equal(['2027-01-05']);
      expect(jan[0].status).to.equal('unpaid');
      expect(await transactionsOf(user)).to.have.length(0); // nothing auto-paid, nothing carried over

      const december = await PaymentOccurrence.find({ recurringPaymentId: bill._id, dueDate: DEC(5) });
      expect(december).to.have.length(1); // the unpaid December record is still stored
      expect(december[0].status).to.equal('unpaid');
    });

    it('the scheduler records due payments as unpaid and never creates transactions', async function () {
      const user = await newUser();
      const bill = await addBill(user, { name: 'Daily', amount: 1, frequency: 'daily', startDate: DEC(1) });
      await syncDueOccurrences({ today: DEC(4) });
      await syncDueOccurrences({ today: DEC(4) }); // idempotent
      const stored = await PaymentOccurrence.find({ recurringPaymentId: bill._id });
      expect(stored.map((o) => o.dueDate).sort()).to.deep.equal([DEC(1), DEC(2), DEC(3), DEC(4)]);
      expect(stored.every((o) => o.status === 'unpaid')).to.equal(true);
      expect(await transactionsOf(user)).to.have.length(0);
    });
  });

  describe('authorization: users cannot touch each other\'s payments', function () {
    let alice, bob, bill;
    before(async function () {
      alice = await newUser();
      bob = await newUser();
      bill = await addBill(alice, { name: 'AliceRent', amount: 900, frequency: 'monthly', startDate: DEC(1) });
      await pay(alice, bill, DEC(1), DEC(5));
    });

    it('requires a login', async function () {
      expect((await request(app).get('/api/payment-occurrences?year=2026&month=12')).status).to.equal(401);
      expect((await request(app).post('/api/payment-occurrences/pay').send({})).status).to.equal(401);
    });

    it('another user cannot confirm, dismiss or undo, and gets the same "not found" as for a missing expense', async function () {
      expect((await pay(bob, bill, DEC(1), DEC(5))).status).to.equal(404);
      expect((await notPaid(bob, bill, DEC(1), DEC(5))).status).to.equal(404);
      expect((await unpay(bob, bill, DEC(1))).status).to.equal(404);
      expect((await transactionsOf(bob))).to.have.length(0);
      expect(await transactionsOf(alice)).to.have.length(1); // Alice's payment untouched
      expect((await PaymentOccurrence.findOne({ recurringPaymentId: bill._id })).status).to.equal('paid');
    });

    it('another user cannot cancel the expense', async function () {
      expect((await authed(bob).del(`/api/recurringbills/${bill._id}?today=${DEC(5)}`)).status).to.equal(404);
      expect(await RecurringPayment.findById(bill._id)).to.not.equal(null);
    });

    it('another user cannot edit it, see it, or create expenses in someone else\'s name', async function () {
      const edit = await request(app).put(`/api/recurringbills/${bill._id}`).set('Authorization', `Bearer ${bob.token}`).send({ amount: 1 });
      expect(edit.status).to.equal(404);
      expect(await list(bob, DEC(5))).to.have.length(0);
      expect((await authed(bob).get('/api/recurringbills')).body).to.have.length(0);

      const forged = await authed(bob).post('/api/recurringbills', { userId: alice.id, name: 'Forged', category: 'Bill', amount: 5, startDate: DEC(1) });
      expect(forged.status).to.equal(201);
      expect(forged.body.userId).to.equal(bob.id); // created for Bob, not Alice
      expect((await authed(alice).get('/api/recurringbills')).body.map((b) => b.name)).to.deep.equal(['AliceRent']);
    });

    it('validates its input', async function () {
      expect((await authed(alice).post('/api/payment-occurrences/pay', { recurringPaymentId: 'nope', dueDate: DEC(1) })).status).to.equal(400);
      expect((await authed(alice).post('/api/payment-occurrences/pay', { recurringPaymentId: bill._id, dueDate: '2026-02-31' })).status).to.equal(400);
      expect((await authed(alice).del('/api/recurringbills/not-an-id')).status).to.equal(404);
    });
  });
});
