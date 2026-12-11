// Calls for user-confirmed payments of fixed expenses. The server owns all the rules (idempotency,
// ownership, creating / removing the transaction); these just send the request and return the JSON.
const BASE_URL = 'http://localhost:3001';

const request = async (method, path, body) => {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || `Request failed (${response.status})`);
  return data;
};

const identity = ({ recurringPaymentId, dueDate }, today) => ({ recurringPaymentId, dueDate, today });

export const fetchMonthOccurrences = async (now, today) =>
  (await request('GET', `/api/payment-occurrences?year=${now.getFullYear()}&month=${now.getMonth() + 1}&today=${today}`)).occurrences;
export const confirmPaid = (occ, today) => request('POST', '/api/payment-occurrences/pay', identity(occ, today));
export const markNotPaid = (occ, today) => request('POST', '/api/payment-occurrences/not-paid', identity(occ, today));
export const markUnpaid = (occ, today) => request('POST', '/api/payment-occurrences/unpay', identity(occ, today));
export const cancelFixedExpense = (recurringPaymentId, today) =>
  request('DELETE', `/api/recurringbills/${recurringPaymentId}?today=${today}`);
