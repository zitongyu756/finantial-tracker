import User from '../models/User.js';
import RecurringPayment from '../models/RecurringPayment.js';
import PaymentOccurrence from '../models/PaymentOccurrence.js';
import { ensurePersonalBudget } from './budgetSpaces.js';
import { occurrencesInMonth, existsInMonth, createdMonthIndex, occursOn, parseDateOnly, formatDateOnly, normalizeFrequency } from './schedule.js';

// User-confirmed payments of recurring expenses.
//
// Consistency without multi-document transactions (the database may be a standalone MongoDB):
//  - An occurrence has a stable identity: (recurringPaymentId, dueDate), unique-indexed.
//  - Its transaction ALWAYS uses the occurrence's own _id as the transaction _id.
//  - Paying = (1) conditionally push that transaction (a no-op if it is already there; the
//    condition is evaluated atomically, so retries and double clicks cannot duplicate it),
//    then (2) mark the occurrence paid.
//  - Undoing = (1) pull exactly that transaction, then (2) mark the occurrence unpaid.
//  - If a request dies between the two steps, `reconcile` repairs the one-sided state on the
//    next read, in the direction of the user's intent.

export class PaymentError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const noonUtc = (dateString) => {
  const { y, m, d } = parseDateOnly(dateString);
  return new Date(Date.UTC(y, m, d, 12));
};

export const monthBounds = (year, month) => ({
  first: formatDateOnly({ y: year, m: month, d: 1 }),
  last: formatDateOnly({ y: year, m: month, d: new Date(Date.UTC(year, month + 1, 0)).getUTCDate() }),
});

// What the API returns for one occurrence. `occ` may be null (not stored yet) and `bill` may be
// null (the expense was cancelled; only its paid history remains).
// Paid payments, payments of removed expenses and payments of PAST months are shown from their saved record
// (name / category / amount as they were); only the current month's unpaid payments follow the live expense.
export function toView(bill, occ, dueDate, currentFirst = '') {
  const paid = occ?.status === 'paid';
  const past = !!occ && !!currentFirst && dueDate < currentFirst;
  const source = paid || !bill || past ? occ : bill;
  return {
    key: `${bill?._id ?? occ.recurringPaymentId}:${dueDate}`,
    occurrenceId: occ?._id ?? null,
    recurringPaymentId: String(bill?._id ?? occ.recurringPaymentId),
    name: source.name,
    category: source.category,
    amount: source.amount,
    frequency: bill ? normalizeFrequency(bill.frequency) : null,
    dueDate,
    status: occ?.status ?? 'unpaid',
    paidAt: occ?.paidAt ?? null,
    dismissedOn: occ?.dismissedOn ?? null,
    transactionId: occ?.transactionId ?? null,
    canceled: !bill,
  };
}

async function ensureOccurrence(bill, dueDate) {
  const find = { recurringPaymentId: bill._id, dueDate };
  try {
    return await PaymentOccurrence.findOneAndUpdate(
      find,
      { $setOnInsert: { userId: bill.userId, budgetSpaceId: bill.budgetSpaceId, name: bill.name, category: bill.category, amount: bill.amount, status: 'unpaid' } },
      { upsert: true, new: true }
    );
  } catch (error) {
    if (error.code === 11000) return PaymentOccurrence.findOne(find); // lost a race with an identical request
    throw error;
  }
}

// Stores an (unpaid) row for every payment of the current month that has come due. Used by the
// daily scheduler and before listing, so history exists even if the user never acts on a payment.
// It never creates transactions.
export async function syncDueOccurrences({ userId = null, today }) {
  const t = parseDateOnly(today);
  const bills = await RecurringPayment.find(userId ? { userId } : {});
  const ops = [];
  for (const bill of bills) {
    for (const dueDate of occurrencesInMonth(bill, t.y, t.m)) {
      if (dueDate > today) continue;
      ops.push({
        updateOne: {
          filter: { recurringPaymentId: bill._id, dueDate },
          update: { $setOnInsert: { userId: bill.userId, budgetSpaceId: bill.budgetSpaceId, name: bill.name, category: bill.category, amount: bill.amount, status: 'unpaid' } },
          upsert: true,
        },
      });
    }
  }
  if (ops.length) {
    try {
      await PaymentOccurrence.bulkWrite(ops, { ordered: false });
    } catch (error) {
      if (!(error.code === 11000 || error.writeErrors?.every((e) => e.code === 11000))) throw error;
    }
  }
  return ops.length;
}

// Repairs occurrences left half-done by a failed request: transaction and status must agree.
export async function reconcile(userId, occurrences) {
  if (!occurrences.length) return occurrences;
  const user = await User.findById(userId).select('transactions._id');
  const txIds = new Set((user?.transactions || []).map((t) => String(t._id)));

  for (const occ of occurrences) {
    const hasTx = txIds.has(String(occ._id));
    if (occ.status === 'paid' && !hasTx) {
      await PaymentOccurrence.updateOne({ _id: occ._id }, { $set: { status: 'unpaid' }, $unset: { paidAt: '', transactionId: '' } });
      occ.status = 'unpaid';
      occ.paidAt = undefined;
      occ.transactionId = undefined;
    } else if (occ.status === 'unpaid' && hasTx) {
      const paidAt = new Date();
      await PaymentOccurrence.updateOne({ _id: occ._id }, { $set: { status: 'paid', paidAt, transactionId: occ._id }, $unset: { dismissedOn: '' } });
      occ.status = 'paid';
      occ.paidAt = paidAt;
      occ.transactionId = occ._id;
      occ.dismissedOn = undefined;
    }
  }
  return occurrences;
}

// Every payment scheduled in the given month (month is 0-11) with each one's stored state. Past months come
// from saved records (see snapshotPastMonths) so later edits or deletion of an expense do not change them.
export async function listMonth({ userId, year, month, today }) {
  const t = parseDateOnly(today);
  if (t.y === year && t.m === month) await syncDueOccurrences({ userId, today });

  const { first, last } = monthBounds(year, month);
  const currentFirst = monthBounds(t.y, t.m).first;
  const bills = await RecurringPayment.find({ userId });
  const stored = await reconcile(userId, await PaymentOccurrence.find({ userId, dueDate: { $gte: first, $lte: last } }));
  const byKey = new Map(stored.map((o) => [`${o.recurringPaymentId}:${o.dueDate}`, o]));
  const billById = new Map(bills.map((b) => [String(b._id), b]));

  const views = [];
  const seen = new Set();
  for (const bill of bills) {
    // A month before the expense's freeze date is described only by its saved records.
    const frozen = bill.historyFrozenBefore && first < bill.historyFrozenBefore;
    const derived = frozen ? [] : occurrencesInMonth(bill, year, month);
    for (const dueDate of derived) {
      const key = `${bill._id}:${dueDate}`;
      seen.add(key);
      views.push(toView(bill, byKey.get(key) || null, dueDate, currentFirst));
    }
  }
  // Saved records not produced by the live schedule: paid ones, earlier months' records, and removed expenses.
  for (const occ of stored) {
    const key = `${occ.recurringPaymentId}:${occ.dueDate}`;
    if (seen.has(key)) continue;
    // Unpaid records dated before the expense existed are invalid leftovers; paid history is always kept.
    const owner = billById.get(String(occ.recurringPaymentId));
    const before = owner && !existsInMonth(owner, year, month);
    if (occ.status === 'paid' || (occ.dueDate < currentFirst && !before)) {
      views.push(toView(billById.get(String(occ.recurringPaymentId)) || null, occ, occ.dueDate, currentFirst));
    }
  }
  return views.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.name.localeCompare(b.name));
}

// Before an expense is edited or removed, save its payments from earlier months as records, so those months
// keep showing what was actually due (amounts, dates). Existing records are never overwritten. Looks back
// at most 60 months.
export async function snapshotPastMonths(bill, today) {
  const t = parseDateOnly(today);
  const currentIndex = t.y * 12 + t.m;
  const startDate = bill.startDate ? new Date(bill.startDate) : null;
  const startIndex = Math.max(startDate ? startDate.getUTCFullYear() * 12 + startDate.getUTCMonth() : currentIndex - 12, createdMonthIndex(bill) ?? -Infinity);
  const ops = [];
  for (let index = Math.max(startIndex, currentIndex - 60); index < currentIndex; index += 1) {
    for (const dueDate of occurrencesInMonth(bill, Math.floor(index / 12), index % 12)) {
      ops.push({
        updateOne: {
          filter: { recurringPaymentId: bill._id, dueDate },
          update: { $setOnInsert: { userId: bill.userId, budgetSpaceId: bill.budgetSpaceId, name: bill.name, category: bill.category, amount: bill.amount, status: 'unpaid' } },
          upsert: true,
        },
      });
    }
  }
  if (ops.length) {
    try {
      await PaymentOccurrence.bulkWrite(ops, { ordered: false });
    } catch (error) {
      if (!(error.code === 11000 || error.writeErrors?.every((e) => e.code === 11000))) throw error;
    }
  }
  await RecurringPayment.updateOne({ _id: bill._id }, { $set: { historyFrozenBefore: monthBounds(t.y, t.m).first } });
}

async function findOwnedBill(userId, recurringPaymentId) {
  const bill = await RecurringPayment.findOne({ _id: recurringPaymentId, userId });
  // 404 (not 403) for someone else's expense: do not reveal that it exists.
  if (!bill) throw new PaymentError(404, 'Fixed expense not found.');
  return bill;
}

function assertPayable(bill, dueDate, today, hasRecord = false) {
  // A saved record proves the payment was due (even if the expense was later edited or removed).
  if (!hasRecord && !occursOn(bill, dueDate)) throw new PaymentError(400, 'That date is not a scheduled payment for this expense.');
  if (dueDate > today) throw new PaymentError(400, 'This payment is not due yet.');
}

// "Paid": create the fixed-expense transaction exactly once and mark the occurrence paid.
// Works for earlier months too: the transaction is dated on the due date, so that month's spending includes it,
// and it uses the amount the payment had at the time (its saved record), even if the expense changed since.
export async function confirmPayment({ userId, recurringPaymentId, dueDate, today }) {
  const currentFirst = monthBounds(parseDateOnly(today).y, parseDateOnly(today).m).first;
  const record = await PaymentOccurrence.findOne({ userId, recurringPaymentId, dueDate });
  const live = await RecurringPayment.findOne({ _id: recurringPaymentId, userId });
  if (!live && !(record && dueDate < currentFirst)) throw new PaymentError(404, 'Fixed expense not found.');
  assertPayable(live, dueDate, today, !!record);

  // Fixed-expense transactions always belong to the Personal Budget, whatever budget is on screen.
  const personal = await ensurePersonalBudget(userId);
  const occ = record || (await ensureOccurrence(live, dueDate));
  const source = dueDate < currentFirst || !live ? occ : live; // past payments keep their saved amount

  // Step 1: the transaction (atomic, conditional: never duplicated).
  await User.updateOne(
    { _id: userId, 'transactions._id': { $ne: occ._id } },
    {
      $push: {
        transactions: {
          _id: occ._id,
          merchant: source.name,
          category: source.category,
          amount: source.amount,
          date: noonUtc(dueDate),
          recurringPaymentId: occ.recurringPaymentId,
          budgetSpaceId: personal._id,
        },
      },
    }
  );
  const user = await User.findById(userId).select('transactions');
  const transaction = user.transactions.id(occ._id);

  // Step 2: the status (a no-op when already paid, so repeated requests are harmless).
  await PaymentOccurrence.updateOne(
    { _id: occ._id, status: { $ne: 'paid' } },
    {
      $set: { status: 'paid', paidAt: new Date(), transactionId: occ._id, name: transaction.merchant, category: transaction.category, amount: transaction.amount },
      $unset: { dismissedOn: '' },
    }
  );

  return { occurrence: toView(live, await PaymentOccurrence.findById(occ._id), dueDate, currentFirst), transaction };
}

// "Not Paid": stays unpaid, no transaction; the reminder is hidden for the rest of `today`.
export async function dismissForToday({ userId, recurringPaymentId, dueDate, today }) {
  const bill = await findOwnedBill(userId, recurringPaymentId);
  assertPayable(bill, dueDate, today);
  const occ = await ensureOccurrence(bill, dueDate);
  if (occ.status === 'unpaid') {
    await PaymentOccurrence.updateOne({ _id: occ._id, status: 'unpaid' }, { $set: { dismissedOn: today } });
  }
  return { occurrence: toView(bill, await PaymentOccurrence.findById(occ._id), dueDate) };
}

// "Mark as unpaid": removes exactly this occurrence's transaction and restores the reminder.
export async function undoPayment({ userId, recurringPaymentId, dueDate, today }) {
  const occ = await PaymentOccurrence.findOne({ userId, recurringPaymentId, dueDate });
  if (!occ) throw new PaymentError(404, 'Payment not found.');

  // Step 1: remove only the transaction that belongs to this occurrence.
  await User.updateOne({ _id: userId }, { $pull: { transactions: { _id: occ._id, recurringPaymentId: occ.recurringPaymentId } } });
  // Step 2: back to unpaid, and clear the dismissal so the reminder returns.
  await PaymentOccurrence.updateOne(
    { _id: occ._id },
    { $set: { status: 'unpaid' }, $unset: { paidAt: '', transactionId: '', dismissedOn: '' } }
  );

  const bill = await RecurringPayment.findOne({ _id: recurringPaymentId, userId });
  const currentFirst = today ? monthBounds(parseDateOnly(today).y, parseDateOnly(today).m).first : '';
  return { occurrence: toView(bill, await PaymentOccurrence.findById(occ._id), dueDate, currentFirst), removedTransactionId: String(occ._id) };
}

// "Cancel": delete the expense and its unpaid payments from this month on. Paid payments, their
// transactions, and older months' records are kept.
export async function cancelExpense({ userId, recurringPaymentId, today }) {
  const existing = await RecurringPayment.findOne({ _id: recurringPaymentId, userId });
  if (!existing) throw new PaymentError(404, 'Fixed expense not found.');
  await snapshotPastMonths(existing, today); // earlier months keep their payments after the expense is gone
  const bill = await RecurringPayment.findOneAndDelete({ _id: recurringPaymentId, userId });
  if (!bill) throw new PaymentError(404, 'Fixed expense not found.');
  const t = parseDateOnly(today);
  const { first } = monthBounds(t.y, t.m);
  const removed = await PaymentOccurrence.deleteMany({
    userId,
    recurringPaymentId: bill._id,
    status: 'unpaid',
    dueDate: { $gte: first },
  });
  return { removedOccurrences: removed.deletedCount };
}
