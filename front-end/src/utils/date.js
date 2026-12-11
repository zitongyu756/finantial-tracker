const pad = (n) => String(n).padStart(2, '0');

// Today's date in the user's LOCAL timezone, formatted for <input type="date"> (YYYY-MM-DD).
// (new Date().toISOString() would give the UTC date, which can be tomorrow/yesterday locally.)
export const todayLocal = () => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

// Transaction dates are calendar dates stored at a fixed UTC time (noon for new records,
// midnight for older ones), so read and display them in UTC to get the date the user chose,
// whatever timezone the browser is in.
export const toDateInputValue = (value) => new Date(value).toISOString().split('T')[0];

export const formatTransactionDate = (value) =>
  new Date(value).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

// 'YYYY-MM-DD' (a calendar date, no timezone) -> "Dec 14, 2026".
export const formatDueDate = (dateString) => {
  if (!dateString) return 'N/A';
  const d = new Date(`${dateString}T12:00:00Z`);
  return Number.isNaN(d.getTime())
    ? 'N/A'
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};

// Same without the year, for the current month's list: "Dec 14".
export const formatDueDay = (dateString) =>
  formatDueDate(dateString).replace(/,\s*\d{4}$/, '');

// A bill created before frequencies existed only knows its day of the month: use that day in
// the current month as the starting date shown in the edit form.
export const startDateForLegacyBill = (dayOfMonth, now = new Date()) => {
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const day = Math.min(Math.max(Number(dayOfMonth) || 1, 1), lastDay);
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(day)}`;
};

// 'YYYY-MM-DD' -> 'December 10, 2026' (a calendar date, so no timezone shifting).
export const formatLongDate = (dateString) =>
  new Date(`${dateString}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

// Month helpers (month is 0-11, as in Date). Everything uses the user's LOCAL calendar.
export const monthKey = (year, month) => `${year}-${String(month + 1).padStart(2, '0')}`;
export const lastDayOfMonth = (year, month) =>
  `${monthKey(year, month)}-${String(new Date(year, month + 1, 0).getDate()).padStart(2, '0')}`;
export const monthIndex = (year, month) => year * 12 + month;
