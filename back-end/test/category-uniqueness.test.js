import { expect } from 'chai';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app.js';
import User from '../models/User.js';

// Run with a throwaway database, e.g.:
//   MONGODB_URI=mongodb://127.0.0.1:27017/financial-tracker-test npx mocha --exit test/category-uniqueness.test.js
const dbName = () => mongoose.connection.name || '';

const signup = (n) =>
  request(app).post('/user/signup').send({
    firstName: `First${n}`,
    lastName: `Last${n}`,
    username: `catuser${n}`,
    email: `catuser${n}@example.com`,
    password: 'secret123',
  });

describe('Default categories are per-user, not global', function () {
  before(async function () {
    await mongoose.connection.asPromise();
    if (!/test/i.test(dbName())) {
      throw new Error(`Refusing to run against non-test database "${dbName()}"`);
    }
    await User.init(); // make sure the schema's indexes are built
    await User.deleteMany({ username: /^catuser/ });
  });

  after(async function () {
    if (/test/i.test(dbName())) await mongoose.connection.dropDatabase();
  });

  it('registers two different users who get identical default categories', async function () {
    const first = await signup(1);
    const second = await signup(2);
    expect(first.status, JSON.stringify(first.body)).to.equal(201);
    expect(second.status, JSON.stringify(second.body)).to.equal(201);

    const users = await User.find({ username: /^catuser/ });
    expect(users).to.have.length(2);
    const names = users.map((u) => u.categories.map((c) => c.name).sort());
    expect(names[0]).to.deep.equal(names[1]);
    expect(names[0]).to.include.members(['Food', 'Bill', 'Subscription']);
  });

  it('has no unique index on categories.name', async function () {
    const indexes = await User.collection.indexes();
    expect(indexes.some((i) => i.key['categories.name'])).to.equal(false);
  });

  it('still rejects duplicate category names within one user', async function () {
    const user = await User.findOne({ username: 'catuser1' });
    user.categories.push({ name: 'Food' });
    let error;
    try {
      await user.save();
    } catch (e) {
      error = e;
    }
    expect(error, 'expected a validation error').to.exist;
    expect(error.message).to.match(/unique per user/);
  });
});
