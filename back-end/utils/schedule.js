// Recurring-payment scheduling.
//
// A bill has a `frequency` and a `startDate` (its first due date, a calendar date). Every
// occurrence is computed from that anchor, never from the previous occurrence, so dates do
// not drift (a monthly bill starting Jan 31 is due Feb 28, Mar 31, Apr 30, ... not Mar 3).
//
// Dates are plain calendar dates ('YYYY-MM-DD'); all arithmetic is done on UTC day numbers,
// so timezones and DST can never shift a due date.
//
// Legacy bills (created before frequencies existed) have no `frequency`/`startDate`, only a
// day of the month in `dueDate`; they are treated as monthly on that day.

export const FREQUENCIES = ['daily', 'weekly', 'biweekly', 'monthly', 'quarterly', 'semiannually', 'annually'];

const DAY_STEP = { daily: 1, weekly: 7, biweekly: 14 };
const MONTH_STEP = { monthly: 1, quarterly: 3, semiannually: 6, annually: 12 };
const MS_PER_DAY = 86400000;

export const normalizeFrequency = (frequency) => (FREQUENCIES.includes(frequency) ? frequency : 'monthly');

// 'YYYY-MM-DD' string or Date (read in UTC) -> { y, m (0-11), d }, or null if invalid.
export function parseDateOnly(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return { y: value.getUTCFullYear(), m: value.getUTCMonth(), d: value.getUTCDate() };
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const check = new Date(Date.UTC(y, m, d));
  const real = check.getUTCFullYear() === y && check.getUTCMonth() === m && check.getUTCDate() === d;
  return real ? { y, m, d } : null; // rejects things like 2026-02-31
}

export const formatDateOnly = ({ y, m, d }) =>
  `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

const toDayNumber = ({ y, m, d }) => Math.round(Date.UTC(y, m, d) / MS_PER_DAY);
const fromDayNumber = (n) => {
  const date = new Date(n * MS_PER_DAY);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth(), d: date.getUTCDate() };
};
const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

// Today's date in the server's local calendar, as 'YYYY-MM-DD'.
export const todayString = (now = new Date()) =>
  formatDateOnly({ y: now.getFullYear(), m: now.getMonth(), d: now.getDate() });

export const daysUntil = (fromString, toString) => {
  const from = parseDateOnly(fromString);
  const to = parseDateOnly(toString);
  return from && to ? toDayNumber(to) - toDayNumber(from) : null;
};

function scheduleOf(bill) {
  const legacyDay = Number(bill.dueDate);
  return {
    frequency: normalizeFrequency(bill.frequency),
    start: bill.startDate ? parseDateOnly(bill.startDate) : null,
    legacyDay: Number.isInteger(legacyDay) && legacyDay >= 1 && legacyDay <= 31 ? legacyDay : null,
  };
}

// The month (year * 12 + month0) an expense was created in: its `createdAt`, or for older records the timestamp
// inside its id. null when unknown (plain objects). An expense never exists in an earlier month, whatever its
// start date says.
export function createdMonthIndex(bill) {
  const created = bill.createdAt ? new Date(bill.createdAt) : bill._id?.getTimestamp?.();
  return created && !Number.isNaN(created.getTime()) ? created.getUTCFullYear() * 12 + created.getUTCMonth() : null;
}
export const existsInMonth = (bill, year, month) => {
  const created = createdMonthIndex(bill);
  return created === null || year * 12 + month >= created;
};

// All due dates ('YYYY-MM-DD') that fall inside the given calendar month (month is 0-11).
export function occurrencesInMonth(bill, year, month) {
  if (!existsInMonth(bill, year, month)) return [];
  const { frequency, start, legacyDay } = scheduleOf(bill);

  if (frequency in DAY_STEP) {
    if (!start) return [];
    const step = DAY_STEP[frequency];
    const first = toDayNumber({ y: year, m: month, d: 1 });
    const last = toDayNumber({ y: year, m: month, d: daysInMonth(year, month) });
    const startN = toDayNumber(start);
    let n = startN < first ? startN + Math.ceil((first - startN) / step) * step : startN;
    const dates = [];
    for (; n <= last; n += step) dates.push(formatDateOnly(fromDayNumber(n)));
    return dates;
  }

  const step = MONTH_STEP[frequency];
  const day = start ? start.d : legacyDay;
  if (!day) return [];
  if (start) {
    const monthsSinceStart = year * 12 + month - (start.y * 12 + start.m);
    if (monthsSinceStart < 0 || monthsSinceStart % step !== 0) return [];
  }
  // Clamp to the month's last day (the 31st in a 30-day month, Feb 29 in a non-leap year).
  return [formatDateOnly({ y: year, m: month, d: Math.min(day, daysInMonth(year, month)) })];
}

export const occursOn = (bill, dateString) => {
  const date = parseDateOnly(dateString);
  return !!date && occurrencesInMonth(bill, date.y, date.m).includes(dateString);
};

// The first due date on or after `fromString` ('YYYY-MM-DD'), or null.
export function nextOccurrence(bill, fromString) {
  const from = parseDateOnly(fromString);
  if (!from) return null;
  const { frequency, start } = scheduleOf(bill);

  if (frequency in DAY_STEP) {
    if (!start) return null;
    const step = DAY_STEP[frequency];
    const fromN = toDayNumber(from);
    const startN = toDayNumber(start);
    const n = fromN <= startN ? startN : startN + Math.ceil((fromN - startN) / step) * step;
    return formatDateOnly(fromDayNumber(n));
  }

  // Month-based: begin at whichever is later, the current month or the start month, and look
  // up to a year ahead (the longest interval is 12 months).
  const fromIndex = from.y * 12 + from.m;
  const firstIndex = start ? Math.max(fromIndex, start.y * 12 + start.m) : fromIndex;
  const fromString0 = formatDateOnly(from);
  for (let i = 0; i <= 12; i += 1) {
    const index = firstIndex + i;
    const [candidate] = occurrencesInMonth(bill, Math.floor(index / 12), index % 12);
    if (candidate && candidate >= fromString0) return candidate;
  }
  return null;
}

// The API representation of a bill: the stored fields plus the computed schedule.
export function describeBill(bill, { year, month, today } = {}) {
  const plain = typeof bill.toObject === 'function' ? bill.toObject() : { ...bill };
  const start = plain.startDate ? parseDateOnly(plain.startDate) : null;
  const result = {
    ...plain,
    frequency: normalizeFrequency(plain.frequency),
    startDate: start ? formatDateOnly(start) : null,
    nextDue: today ? nextOccurrence(plain, today) : null,
  };
  if (Number.isInteger(year) && Number.isInteger(month)) {
    result.occurrences = occurrencesInMonth(plain, year, month);
  }
  return result;
}
