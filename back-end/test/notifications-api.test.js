import { expect } from 'chai';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app.js';
import User from '../models/User.js';
import BudgetSpace from '../models/BudgetSpace.js';
import RecurringPayment from '../models/RecurringPayment.js';
import PaymentOccurrence from '../models/PaymentOccurrence.js';

// MONGODB_URI=mongodb://127.0.0.1:27017/financial-tracker-test npx mocha --exit test/notifications-api.test.js
let seq = 0;
async function newUser() {
  seq += 1;
  const creds = { email: `notif${seq}@example.com`, password: 'secret123' };
  await request(app).post('/user/signup').send({ firstName: 'N', lastName: `U${seq}`, username: `notifuser${seq}`, ...creds });
  const res = await request(app).post('/user/login').send(creds);
  return { token: res.body.token, id: res.body.user.id };
}
const api = (u) => ({
  get: (url) => request(app).get(url).set('Authorization', `Bearer ${u.token}`),
  post: (url, b) => request(app).post(url).set('Authorization', `Bearer ${u.token}`).send(b),
});
const addBill = async (u, b) => (await api(u).post('/api/recurringbills', { category: 'Bill', amount: 10, ...b })).body;
const notes = async (u, today) => (await api(u).get(`/api/notifications?today=${today}`)).body;

describe('Notifications API (subscriptions and upcoming bills)', function () {
  this.timeout(10000);
  before(async function () {
    await mongoose.connection.asPromise();
    if (!/test/i.test(mongoose.connection.name)) throw new Error('Refusing to run on a non-test database');
    await mongoose.connection.dropDatabase();
    await Promise.all([User.init(), BudgetSpace.init(), RecurringPayment.init(), PaymentOccurrence.init()]);
  });
  after(async function () { if (/test/i.test(mongoose.connection.name)) await mongoose.connection.dropDatabase(); });

  it('lists every active subscription with amount, frequency and next payment date; other bills only within 5 days', async function () {
    const u = await newUser();
    await addBill(u, { name: 'Netflix', category: 'Subscription', amount: 15.5, frequency: 'monthly', startDate: '2026-12-20' });
    await addBill(u, { name: 'Gym', category: 'subscription', amount: 30, frequency: 'weekly', startDate: '2026-12-01' }); // case-insensitive category
    await addBill(u, { name: 'Insurance', amount: 560, frequency: 'annually', startDate: '2027-06-01' });
    await addBill(u, { name: 'Internet', amount: 70, frequency: 'monthly', startDate: '2026-12-14' }); // due in 4 days
    await addBill(u, { name: 'Water', amount: 40, frequency: 'monthly', startDate: '2026-12-17' }); // due in 7 days
    const n = await notes(u, '2026-12-10');
    expect(n.subscriptions.map((s) => [s.name, s.amount, s.frequency, s.nextDue])).to.deep.equal([
      ['Gym', 30, 'weekly', '2026-12-15'], ['Netflix', 15.5, 'monthly', '2026-12-20'],
    ]);
    expect(n.upcomingBills.map((b) => [b.name, b.daysUntilDue])).to.deep.equal([['Internet', 4]]);
  });

  it('a payment due today is not "upcoming" (the Paid / Not Paid reminder covers it), nor are overdue ones', async function () {
    const u = await newUser();
    await addBill(u, { name: 'DueToday', startDate: '2026-12-10' });
    await addBill(u, { name: 'Overdue', startDate: '2026-12-02', frequency: 'monthly' });
    await addBill(u, { name: 'Tomorrow', startDate: '2026-12-11' });
    await addBill(u, { name: 'FiveDays', startDate: '2026-12-15' });
    await addBill(u, { name: 'SixDays', startDate: '2026-12-16' });
    expect((await notes(u, '2026-12-10')).upcomingBills.map((b) => b.name)).to.deep.equal(['Tomorrow', 'FiveDays']);
  });

  it('a confirmed payment is no longer upcoming, and a subscription moves on to its next date', async function () {
    const u = await newUser();
    const rent = await addBill(u, { name: 'Rent', startDate: '2026-12-13' });
    const sub = await addBill(u, { name: 'Spotify', category: 'Subscription', frequency: 'daily', startDate: '2026-12-01' });
    expect((await notes(u, '2026-12-12')).upcomingBills.map((b) => b.name)).to.deep.equal(['Rent']);
    // paying Spotify's payment due today moves its next date to tomorrow; paying Rent's (when due) removes it
    await api(u).post('/api/payment-occurrences/pay', { recurringPaymentId: sub._id, dueDate: '2026-12-12', today: '2026-12-12' });
    expect((await notes(u, '2026-12-12')).subscriptions[0]).to.include({ name: 'Spotify', nextDue: '2026-12-13' });
    await api(u).post('/api/payment-occurrences/pay', { recurringPaymentId: rent._id, dueDate: '2026-12-13', today: '2026-12-13' });
    expect((await notes(u, '2026-12-12')).upcomingBills).to.have.length(0);
  });

  it('a cancelled expense disappears, a user with nothing gets empty lists, and data is per user', async function () {
    const a = await newUser();
    const b = await newUser();
    const bill = await addBill(a, { name: 'Gone', category: 'Subscription', startDate: '2026-12-12' });
    expect((await notes(a, '2026-12-10')).subscriptions).to.have.length(1);
    expect((await notes(b, '2026-12-10'))).to.deep.equal({ subscriptions: [], upcomingBills: [] });
    await request(app).delete(`/api/recurringbills/${bill._id}?today=2026-12-10`).set('Authorization', `Bearer ${a.token}`);
    expect((await notes(a, '2026-12-10')).subscriptions).to.have.length(0);
    expect((await api(a).get('/api/notifications?today=nope')).status).to.equal(400);
  });
});
