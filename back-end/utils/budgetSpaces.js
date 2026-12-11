import mongoose from 'mongoose';
import User from '../models/User.js';
import BudgetSpace from '../models/BudgetSpace.js';
import RecurringPayment from '../models/RecurringPayment.js';
import PaymentOccurrence from '../models/PaymentOccurrence.js';
import { parseDateOnly } from './schedule.js';

export class BudgetSpaceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const DEFAULT_CATEGORIES = ['Food', 'Transportation', 'Bill', 'Subscription', 'Entertainment'];
export const PERSONAL_NAME = 'Personal Budget';

// Returns the user's default Personal Budget, creating it if needed, and makes sure every existing
// record of the user has been adopted by it. Safe to call any number of times, concurrently:
//  - the unique partial index guarantees a single default space per user;
//  - adopting only touches records that have no budgetSpaceId yet, so nothing is duplicated or moved.
export async function ensurePersonalBudget(userId) {
  let space = await BudgetSpace.findOne({ userId, isDefault: true });

  if (!space) {
    const user = await User.findById(userId).select('categories budgetLimits');
    if (!user) throw new BudgetSpaceError(404, 'User not found.');
    const legacyCategories = (user.categories || []).map((c) => ({ name: c.name }));
    try {
      space = await BudgetSpace.create({
        userId,
        name: PERSONAL_NAME,
        type: 'monthly',
        isDefault: true,
        // Existing users keep their categories and limits; new users get the defaults.
        categories: legacyCategories.length ? legacyCategories : DEFAULT_CATEGORIES.map((name) => ({ name })),
        budgetLimits: {
          monthlyLimit: user.budgetLimits?.monthlyLimit || 0,
          categories: (user.budgetLimits?.categories || []).map((c) => ({ name: c.name, limit: c.limit })),
        },
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      space = await BudgetSpace.findOne({ userId, isDefault: true }); // lost a race with an identical request
    }
  }

  if (!space.legacyAdopted) await adoptLegacyRecords(space);
  return space;
}

// Tags records created before budget spaces existed with the Personal Budget. Idempotent.
export async function adoptLegacyRecords(space) {
  const userId = space.userId;
  await User.updateOne(
    { _id: userId },
    { $set: { 'transactions.$[t].budgetSpaceId': space._id } },
    { arrayFilters: [{ 't.budgetSpaceId': { $exists: false } }] }
  );
  await RecurringPayment.updateMany({ userId, budgetSpaceId: { $exists: false } }, { $set: { budgetSpaceId: space._id } });
  await PaymentOccurrence.updateMany({ userId, budgetSpaceId: { $exists: false } }, { $set: { budgetSpaceId: space._id } });
  await BudgetSpace.updateOne({ _id: space._id }, { $set: { legacyAdopted: true } });
  space.legacyAdopted = true;
}

// Finds a budget space the user owns. No id = the Personal Budget. Someone else's space looks
// exactly like a missing one (404). With { write: true } an archived space is refused (403).
export async function getOwnedSpace(userId, budgetSpaceId, { write = false } = {}) {
  if (!budgetSpaceId) {
    return ensurePersonalBudget(userId); // never archived
  }
  if (!mongoose.isValidObjectId(budgetSpaceId)) throw new BudgetSpaceError(404, 'Budget not found.');
  await ensurePersonalBudget(userId); // so the user's default space always exists
  const space = await BudgetSpace.findOne({ _id: budgetSpaceId, userId });
  if (!space) throw new BudgetSpaceError(404, 'Budget not found.');
  if (write && space.status === 'archived') {
    throw new BudgetSpaceError(403, 'This budget is archived. Restore it to make changes.');
  }
  return space;
}

// Which space a stored transaction belongs to. Untagged (older) records belong to the Personal Budget.
export const transactionSpaceId = (transaction, personal) => String(transaction.budgetSpaceId || personal._id);
export const inSpace = (transaction, space) => (transaction.budgetSpaceId ? String(transaction.budgetSpaceId) === String(space._id) : !!space.isDefault);

export function validateSpaceInput({ name, type, startDate, endDate }, { partial = false } = {}) {
  const out = {};
  if (!partial || name !== undefined) {
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed) throw new BudgetSpaceError(400, 'Budget name is required.');
    if (trimmed.length > 60) throw new BudgetSpaceError(400, 'Budget name must be 60 characters or fewer.');
    out.name = trimmed;
  }
  if (!partial) {
    if (!['monthly', 'project'].includes(type)) throw new BudgetSpaceError(400, 'Budget type must be "monthly" or "project".');
    out.type = type;
  }
  for (const [key, value] of [['startDate', startDate], ['endDate', endDate]]) {
    if (value === undefined) continue;
    if (value === null || value === '') { out[key] = null; continue; }
    if (typeof value !== 'string' || !parseDateOnly(value)) throw new BudgetSpaceError(400, `Invalid ${key === 'startDate' ? 'start' : 'end'} date.`);
    out[key] = value;
  }
  return out;
}

export function assertDateOrder(startDate, endDate) {
  if (startDate && endDate && endDate < startDate) throw new BudgetSpaceError(400, 'The end date cannot be earlier than the start date.');
}

// Gives every existing user a Personal Budget and tags their existing records with it.
// Idempotent: running it again changes nothing. Returns counts for reporting.
export async function migrateAllUsers() {
  const users = await User.find({}).select('_id');
  let created = 0;
  for (const { _id } of users) {
    const existed = await BudgetSpace.exists({ userId: _id, isDefault: true });
    await ensurePersonalBudget(_id);
    if (!existed) created += 1;
  }
  return { users: users.length, personalBudgetsCreated: created };
}

// Limit history. The limits saved before history existed have no known start month, so the first time they are
// seen they are recorded as in force from `currentMonth`; earlier months stay "not recorded".
export async function ensureLimitHistory(space, currentMonth) {
  if (space.limitHistory.length > 0) return;
  const limits = space.budgetLimits || {};
  if (!(limits.monthlyLimit > 0 || (limits.categories || []).length > 0)) return;
  const entry = {
    month: currentMonth,
    monthlyLimit: limits.monthlyLimit || 0,
    categories: (limits.categories || []).map((c) => ({ name: c.name, limit: c.limit })),
  };
  await BudgetSpace.updateOne({ _id: space._id, 'limitHistory.0': { $exists: false } }, { $push: { limitHistory: entry } });
  space.limitHistory.push(entry);
}

// The limits in force in `month` ('YYYY-MM'): the latest history entry at or before it.
export function limitsForMonth(space, month) {
  const entry = [...space.limitHistory].filter((e) => e.month <= month).sort((a, b) => b.month.localeCompare(a.month))[0];
  if (!entry) return { monthlyLimit: 0, categories: [], available: false };
  return { monthlyLimit: entry.monthlyLimit, categories: entry.categories.map((c) => ({ name: c.name, limit: c.limit })), available: true };
}
