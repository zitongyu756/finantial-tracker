const BASE_URL = process.env.REACT_APP_SERVER_HOSTNAME || 'http://localhost:3001';

// Validates the budget form and builds the API payload. Throws an Error with a
// user-facing message when the input is invalid.
export function buildBudgetPayload(monthlyLimit, categories, { allowZero = false, budgetSpaceId } = {}) {
  const limit = parseFloat(monthlyLimit);
  if (!Number.isFinite(limit) || limit < 0) {
    throw new Error('Enter a monthly budget of 0 or more.');
  }
  if (!allowZero && limit === 0) {
    throw new Error('Enter a monthly budget greater than 0.');
  }

  const blank = (v) => v === '' || v === null || v === undefined;
  const filled = (categories || []).filter((c) => c.name && !blank(c.limit));
  const sublimits = filled.map((c) => {
    const value = parseFloat(c.limit);
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`Enter a sublimit of 0 or more for ${c.name}.`);
    }
    return { name: c.name, limit: value };
  });

  return { userId: localStorage.getItem('id'), ...(budgetSpaceId && { budgetSpaceId }), monthlyLimit: limit, categories: sublimits };
}

// Saves the budget. Resolves on success; rejects with a user-facing Error message otherwise.
export async function saveBudgetLimits(payload) {
  let response;
  try {
    response = await fetch(`${BASE_URL}/api/budget-limits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${localStorage.getItem('token')}`,
      },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    throw new Error('Could not reach the server. Please try again.');
  }

  if (!response.ok) {
    let message = 'Failed to save budget. Please try again.';
    try {
      const data = await response.json();
      message = data.errors?.map((e) => e.msg).join(' ') || data.error || data.message || message;
    } catch (_) {
      /* keep the generic message */
    }
    throw new Error(message);
  }
}
