// Pure helpers for the Monthly Spending Overview.
//
// Definitions (all for the user's LOCAL calendar month):
//  - Fixed spending         = transactions generated from a recurring bill (they carry a
//                             `recurringPaymentId`). Each is counted once, as an actual expense.
//  - Discretionary spending = every other transaction. Only this is measured against the budget.
//  - Total spending         = discretionary + fixed (actual money spent, no double counting).
//  - Fixed expenses (plan)  = every payment occurrence SCHEDULED to fall in the month (amount x number
//                             of due dates), whether or not it has been paid yet.
//  - A fixed payment is only "paid" once the user confirmed it (that creates its transaction). A due
//    date that has passed makes it "overdue", never "paid".
//  - Total planned          = discretionary budget + fixed expenses (plan).

// Anything that is not a finite number (undefined, null, '', 'abc', NaN, Infinity) counts as 0.
export const toNumber = (value) => {
  const n = typeof value === 'string' ? parseFloat(value) : value;
  return Number.isFinite(n) ? n : 0;
};

export const roundCents = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

const moneyFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const formatMoney = (value) => moneyFormat.format(toNumber(value));

// Transaction dates are calendar dates stored at a fixed UTC time, so read them in UTC and
// compare with the browser's local year/month.
export const isInMonth = (dateValue, year, month) => {
  const d = new Date(dateValue);
  return !Number.isNaN(d.getTime()) && d.getUTCFullYear() === year && d.getUTCMonth() === month;
};

// Whole-number percentage, or null when there is no usable budget (never NaN / Infinity).
// Can exceed 100 when overspending.
export const percentSpent = (spent, budget) => {
  const b = toNumber(budget);
  if (b <= 0) return null;
  return Math.round((toNumber(spent) / b) * 100);
};

const sumAmounts = (list) => roundCents(list.reduce((total, t) => total + toNumber(t.amount), 0));

// State of ONE payment occurrence, comparing 'YYYY-MM-DD' strings (so no timezone arithmetic):
//   paid | scheduled (due in the future) | dueToday | overdue
export const occurrenceState = (occ, today) => {
  if (occ.status === 'paid') return 'paid';
  if (occ.dueDate > today) return 'scheduled';
  return occ.dueDate === today ? 'dueToday' : 'overdue';
};

// Reminders to show: unpaid, already due, not hidden by "Not Paid" earlier today, and in `today`'s
// month (last month's unpaid payments stop reminding when the month rolls over).
export const paymentReminders = (occurrences = [], today = '') =>
  (occurrences || [])
    .filter((o) => o.status !== 'paid' && !o.canceled && o.dueDate.slice(0, 7) === today.slice(0, 7)
      && o.dueDate <= today && o.dismissedOn !== today)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.name.localeCompare(b.name));

const STATE_RANK = { overdue: 0, dueToday: 1, scheduled: 2, paid: 3 };

// `allTime` is for Project Budgets: spending accumulates over the whole project instead of one month.
export function summarizeMonth({ transactions = [], occurrences = [], monthlyLimit = 0, now = new Date(), today = '', allTime = false } = {}) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const todayStr = today || `${year}-${String(month + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const monthTransactions = (transactions || []).filter((t) => allTime || isInMonth(t.date, year, month));
  const fixedTransactions = monthTransactions.filter((t) => t.recurringPaymentId);
  const discretionaryTransactions = monthTransactions.filter((t) => !t.recurringPaymentId);

  const budget = Math.max(toNumber(monthlyLimit), 0);
  const hasBudget = budget > 0;
  const discretionarySpent = sumAmounts(discretionaryTransactions);
  const fixedPaid = sumAmounts(fixedTransactions); // only confirmed payments have a transaction

  // Group this month's payment occurrences by expense. Each keeps its own state, so a weekly bill
  // with five due dates is five independent payments ("2 of 5 paid").
  const groups = new Map();
  (occurrences || []).forEach((occ) => {
    const id = String(occ.recurringPaymentId);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ ...occ, amount: toNumber(occ.amount), state: occurrenceState(occ, todayStr) });
  });

  const fixedBills = [...groups.entries()].map(([id, list]) => {
    const payments = list.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const count = payments.length;
    const paidCount = payments.filter((p) => p.state === 'paid').length;
    const unpaid = payments.filter((p) => p.state !== 'paid');
    // The most urgent unpaid payment decides the label; "paid" only when every payment is confirmed.
    const worst = unpaid.reduce((w, p) => (!w || STATE_RANK[p.state] < STATE_RANK[w] ? p.state : w), null);
    const status = paidCount === count ? 'paid' : paidCount > 0 ? 'partial' : worst;
    return {
      _id: id,
      name: payments[0].name,
      category: payments[0].category,
      frequency: payments[0].frequency || 'monthly',
      amount: payments[0].amount,
      canceled: payments.every((p) => p.canceled),
      payments,
      occurrences: payments.map((p) => p.dueDate),
      count,
      scheduledTotal: roundCents(payments.reduce((t, p) => t + p.amount, 0)),
      paidCount,
      worst, // most urgent unpaid state, shown next to "N of M paid"
      status,
    };
  }).sort((a, b) => a.occurrences[0].localeCompare(b.occurrences[0]) || a.name.localeCompare(b.name));

  const fixedTotal = roundCents(fixedBills.reduce((total, b) => total + b.scheduledTotal, 0));

  return {
    year,
    month,
    today: todayStr,
    totalSpent: roundCents(discretionarySpent + fixedPaid),
    discretionaryTransactions,
    discretionarySpent,
    budget,
    hasBudget,
    percentSpent: hasBudget ? percentSpent(discretionarySpent, budget) : null,
    remaining: hasBudget ? roundCents(budget - discretionarySpent) : null, // negative = over budget
    fixedPaid,
    fixedBills,
    fixedTotal,
    plannedTotal: roundCents(budget + fixedTotal),
  };
}

// Rows for the View Breakdown table: one row for every category of the active budget (`categories`, the
// budget's configured names, custom ones included) plus any category found only in its transactions or
// limits, so no transaction amount is ever left out. Spending is the given transactions (already limited
// to the active budget's discretionary spending), highest first, with each category's share of the total.
// Names are matched ignoring case and surrounding spaces ("food " counts as "Food").
const keyOf = (name) => String(name || '').trim().toLowerCase();

export function categoryBreakdown(transactions = [], categoryLimits = {}, categories = []) {
  const rows = new Map(); // key -> { name, spent, limit }
  const row = (name) => {
    const display = String(name || '').trim() || 'Uncategorized';
    const key = keyOf(display);
    if (!rows.has(key)) rows.set(key, { name: display, spent: 0, limit: 0 });
    return rows.get(key);
  };
  (categories || []).forEach((c) => row(typeof c === 'string' ? c : c?.name));
  Object.entries(categoryLimits || {}).forEach(([name, limit]) => { row(name).limit = toNumber(limit); });
  (transactions || []).forEach((t) => { row(t.category).spent += toNumber(t.amount); });

  const total = roundCents([...rows.values()].reduce((sum, r) => sum + r.spent, 0));
  const list = [...rows.values()].map((r) => {
    const spent = roundCents(r.spent);
    return {
      name: r.name,
      spent,
      percent: total > 0 ? Math.round((spent / total) * 100) : 0,
      limit: r.limit > 0 ? r.limit : null,
      over: r.limit > 0 && spent > r.limit,
    };
  });
  list.sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));
  return { rows: list, total, top: total > 0 ? list[0] : null };
}

// Budget alerts: categories whose spending exceeds their configured limit (custom categories included).
export function budgetAlerts(transactions = [], categoryLimits = {}) {
  return categoryBreakdown(transactions, categoryLimits)
    .rows.filter((r) => r.over)
    .map((r) => ({
      name: r.name, spent: r.spent, limit: r.limit,
      overBy: roundCents(r.spent - r.limit),
      percentSpent: Math.round((r.spent / r.limit) * 100),
    }))
    .sort((a, b) => b.overBy - a.overBy || a.name.localeCompare(b.name));
}
