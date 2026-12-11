import express from 'express';
import { authenticateToken } from './middleware/auth.js';
import User from './models/User.js';
import BudgetSpace from './models/BudgetSpace.js';
import {
  BudgetSpaceError, DEFAULT_CATEGORIES, ensurePersonalBudget, getOwnedSpace, validateSpaceInput, assertDateOrder,
} from './utils/budgetSpaces.js';

// Budget space management. The owner is always the authenticated user (req.user.id); a space that
// belongs to someone else is reported as "not found".
const router = express.Router();
router.use(authenticateToken);

export const serializeSpace = (s) => ({
  id: String(s._id),
  name: s.name,
  type: s.type,
  isDefault: !!s.isDefault,
  status: s.status,
  startDate: s.startDate || null,
  endDate: s.endDate || null,
  archivedAt: s.archivedAt || null,
});

const handle = (action) => async (req, res) => {
  try {
    const result = await action(req, res);
    if (result !== undefined) res.status(result.status || 200).json(result.body);
  } catch (error) {
    if (error instanceof BudgetSpaceError) return res.status(error.status).json({ error: error.message });
    if (error.name === 'ValidationError') return res.status(400).json({ error: error.message });
    console.error('Budget space error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// GET /api/budget-spaces?status=active|archived|all   (default: active). The Personal Budget comes first.
router.get('/', handle(async (req) => {
  await ensurePersonalBudget(req.user.id);
  const status = req.query.status || 'active';
  if (!['active', 'archived', 'all'].includes(status)) throw new BudgetSpaceError(400, 'Invalid status filter.');
  const filter = { userId: req.user.id, ...(status === 'all' ? {} : { status }) };
  const spaces = await BudgetSpace.find(filter).sort({ isDefault: -1, createdAt: 1 });
  return { body: { budgetSpaces: spaces.map(serializeSpace) } };
}));

// POST /api/budget-spaces  { name, type, startDate?, endDate? }
// A new space starts empty: no transactions, no limit, and its own fresh copy of the default categories.
router.post('/', handle(async (req) => {
  await ensurePersonalBudget(req.user.id);
  // The Personal Budget is the only monthly budget: every new budget is a time-bound Project Budget.
  if (req.body.type !== undefined && req.body.type !== 'project') {
    throw new BudgetSpaceError(400, 'New budgets must be Project Budgets. Your Personal Budget covers monthly spending.');
  }
  const fields = validateSpaceInput({ ...req.body, type: 'project' });
  if (!fields.startDate || !fields.endDate) throw new BudgetSpaceError(400, 'A start date and an end date are required.');
  assertDateOrder(fields.startDate, fields.endDate);
  const space = await BudgetSpace.create({
    ...fields,
    userId: req.user.id,
    isDefault: false, // a client can never create a second default space
    categories: DEFAULT_CATEGORIES.map((name) => ({ name })),
    budgetLimits: { monthlyLimit: 0, categories: [] },
  });
  return { status: 201, body: { budgetSpace: serializeSpace(space) } };
}));

// PUT /api/budget-spaces/:id  { name?, startDate?, endDate? }   (rename works for the Personal Budget too)
router.put('/:id', handle(async (req) => {
  const space = await getOwnedSpace(req.user.id, req.params.id, { write: true });
  const fields = validateSpaceInput(req.body, { partial: true });
  if (space.type === 'project') {
    // Dates are required for projects; they can be changed but not cleared.
    if (fields.startDate === null || fields.endDate === null) throw new BudgetSpaceError(400, 'A start date and an end date are required.');
    const startDate = 'startDate' in fields ? fields.startDate : space.startDate;
    const endDate = 'endDate' in fields ? fields.endDate : space.endDate;
    assertDateOrder(startDate, endDate);
  } else {
    delete fields.startDate;
    delete fields.endDate;
  }
  const $set = {};
  const $unset = {};
  for (const [key, value] of Object.entries(fields)) (value === null ? $unset : $set)[key] = value === null ? '' : value;
  const update = {};
  if (Object.keys($set).length) update.$set = $set;
  if (Object.keys($unset).length) update.$unset = $unset;
  const updated = Object.keys(update).length
    ? await BudgetSpace.findOneAndUpdate({ _id: space._id, userId: req.user.id }, update, { new: true, runValidators: true })
    : space;
  return { body: { budgetSpace: serializeSpace(updated) } };
}));

// POST /api/budget-spaces/:id/archive   (never the Personal Budget)
router.post('/:id/archive', handle(async (req) => {
  const space = await getOwnedSpace(req.user.id, req.params.id);
  if (space.isDefault) throw new BudgetSpaceError(403, 'The Personal Budget cannot be archived.');
  if (space.status !== 'archived') {
    space.status = 'archived';
    space.archivedAt = new Date();
    await space.save();
  }
  return { body: { budgetSpace: serializeSpace(space) } };
}));

// POST /api/budget-spaces/:id/restore
router.post('/:id/restore', handle(async (req) => {
  const space = await getOwnedSpace(req.user.id, req.params.id);
  if (space.status !== 'active') {
    space.status = 'active';
    space.archivedAt = undefined;
    await space.save();
  }
  return { body: { budgetSpace: serializeSpace(space) } };
}));

// DELETE /api/budget-spaces/:id   permanently removes the space with its transactions, categories and limits.
// (never the Personal Budget). Transactions go first, so a retry after a failure finishes the job.
router.delete('/:id', handle(async (req) => {
  const space = await getOwnedSpace(req.user.id, req.params.id);
  if (space.isDefault) throw new BudgetSpaceError(403, 'The Personal Budget cannot be deleted.');
  const before = await User.findOne({ _id: req.user.id, 'transactions.budgetSpaceId': space._id }).select('transactions');
  const removedTransactions = before ? before.transactions.filter((t) => String(t.budgetSpaceId) === String(space._id)).length : 0;
  await User.updateOne({ _id: req.user.id }, { $pull: { transactions: { budgetSpaceId: space._id } } });
  await BudgetSpace.deleteOne({ _id: space._id, userId: req.user.id, isDefault: false });
  return { body: { message: 'Budget deleted.', removedTransactions } };
}));

export default router;
