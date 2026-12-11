// Budget space management calls. The server enforces ownership and every rule (the Personal
// Budget can't be archived or deleted, archived budgets are read-only...); these just send requests.
const BASE_URL = process.env.REACT_APP_SERVER_HOSTNAME || 'http://localhost:3001';

async function request(method, path, body) {
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    throw new Error('Could not reach the server. Please try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || data.errors?.map((e) => e.msg).join(' ') || 'Request failed.');
  return data;
}

export const listBudgetSpaces = async () => (await request('GET', '/api/budget-spaces?status=all')).budgetSpaces;
export const createBudgetSpace = async (fields) => (await request('POST', '/api/budget-spaces', fields)).budgetSpace;
export const updateBudgetSpace = async (id, fields) => (await request('PUT', `/api/budget-spaces/${id}`, fields)).budgetSpace;
export const archiveBudgetSpace = async (id) => (await request('POST', `/api/budget-spaces/${id}/archive`)).budgetSpace;
export const restoreBudgetSpace = async (id) => (await request('POST', `/api/budget-spaces/${id}/restore`)).budgetSpace;
export const deleteBudgetSpace = (id) => request('DELETE', `/api/budget-spaces/${id}`);

// Date helpers for the project date range shown in the UI
export const formatSpaceDates = (space, format) => {
  if (!space || space.type !== 'project') return '';
  if (space.startDate && space.endDate) return `${format(space.startDate)} – ${format(space.endDate)}`;
  if (space.startDate) return `Starts ${format(space.startDate)}`;
  if (space.endDate) return `Ends ${format(space.endDate)}`;
  return 'No dates set';
};
