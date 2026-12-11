// One-off, idempotent migration to budget spaces:
//   MONGODB_URI=mongodb://127.0.0.1:27017/financial-tracker-dev node scripts/migrate-budget-spaces.js
// Creates one Personal Budget per user (copying the user's categories and budget limits) and tags
// existing transactions, fixed expenses and payment records with it. Nothing is deleted or
// duplicated, and a second run changes nothing. Back the database up first (mongodump).
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User from '../models/User.js';
import BudgetSpace from '../models/BudgetSpace.js';
import RecurringPayment from '../models/RecurringPayment.js';
import PaymentOccurrence from '../models/PaymentOccurrence.js';
import { migrateAllUsers } from '../utils/budgetSpaces.js';

dotenv.config();
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('Set MONGODB_URI');

const counts = async () => {
  const users = await User.find({}).select('transactions');
  return {
    users: users.length,
    transactions: users.reduce((n, u) => n + u.transactions.length, 0),
    untaggedTransactions: users.reduce((n, u) => n + u.transactions.filter((t) => !t.budgetSpaceId).length, 0),
    recurringPayments: await RecurringPayment.countDocuments(),
    paymentOccurrences: await PaymentOccurrence.countDocuments(),
    budgetSpaces: await BudgetSpace.countDocuments(),
  };
};

await mongoose.connect(uri);
console.log('Database:', mongoose.connection.name);
await BudgetSpace.init(); // make sure the one-default-per-user index exists
console.log('Before:', await counts());
console.log('Migration:', await migrateAllUsers());
console.log('After: ', await counts());
await mongoose.disconnect();
