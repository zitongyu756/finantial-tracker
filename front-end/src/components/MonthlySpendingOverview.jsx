import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatMoney, categoryBreakdown } from '../utils/budget';
import { formatDueDay, formatDueDate } from '../utils/date';
import { formatSpaceDates } from '../utils/budgetSpaceApi';
import { occurrenceState } from '../utils/budget';
import { frequencyLabel } from '../utils/frequency';

// Presentational: everything shown here comes from `summary` (see utils/budget.js), so it
// re-renders with fresh numbers whenever Home's transactions, bills or budget change.
// `space` is a custom budget (Monthly or Project): it shows only the budget, spending, progress, breakdown
// and remaining amount. The Personal Budget (no `space`) keeps its full layout. `readOnly` = archived budget.
function MonthlySpendingOverview({ summary, space = null, readOnly = false, limitsUnavailable = false, categoryLimits = {}, categories = [], onCreateBudget, onEditBudget }) {
  const isProject = space?.type === 'project';
  const [showBreakdown, setShowBreakdown] = useState(false);

  const {
    year, month, totalSpent, discretionarySpent, discretionaryTransactions, budget, hasBudget,
    percentSpent, remaining, fixedBills, fixedTotal, plannedTotal,
  } = summary;

  const monthLabel = new Date(year, month, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const isOver = hasBudget && percentSpent > 100;
  const barWidth = hasBudget ? Math.min(percentSpent, 100) : 0;

  // One payment: show its date. Several (weekly, daily...): show how many and the frequency.
  const dueText = (bill) =>
    bill.count === 1
      ? (bill.occurrences[0] ? `Due ${formatDueDay(bill.occurrences[0])}` : '')
      : `${bill.count} × ${formatMoney(bill.amount)} · ${frequencyLabel(bill.frequency)}`;
  const STATE_TEXT = { paid: 'Paid', dueToday: 'Due Today', overdue: 'Overdue', scheduled: 'Scheduled' };
  const statusText = (bill) =>
    bill.status === 'partial' ? `${bill.paidCount} of ${bill.count} paid` : STATE_TEXT[bill.status];

  // Discretionary spending of the active budget only (current month, or all of a project); no fixed expenses.
  const breakdown = categoryBreakdown(discretionaryTransactions, categoryLimits, categories);

  return (
    <section className="budget-overview">
      <div className="budget-header">
        <h2>{isProject ? space.name : 'Monthly Spending Overview'}</h2>
      </div>
      <p className="overview-muted" data-testid="overview-subtitle">
        {isProject ? `Project Budget · ${formatSpaceDates(space, formatDueDate)}` : space ? `${space.name} · ${monthLabel}` : monthLabel}
      </p>

      {/* Plan = discretionary budget + every fixed payment scheduled this month (Personal Budget only) */}
      {!space && <>
      <div className="overview-total planned">
        <span>Total Planned Monthly Expenses</span>
        <strong data-testid="planned-total">{formatMoney(plannedTotal)}</strong>
      </div>
      <p className="overview-muted overview-plan-note">
        {hasBudget ? formatMoney(budget) : '$0.00 (no budget set)'} discretionary budget + {formatMoney(fixedTotal)} fixed
      </p>

      {/* Discretionary spending vs the user's budget */}
      </>}
      <div className="overview-block">
        <h3>{isProject ? 'Project Spending' : space ? 'Monthly Spending' : 'Discretionary Spending'}</h3>
        {!hasBudget ? (
          <div className="set-budget-container">
            <p>{limitsUnavailable ? 'No budget was recorded for this month' : 'Budget Limits Not Set'}</p>
            <p className="overview-muted">{isProject ? 'Spent so far' : 'Spent this month'}: {formatMoney(discretionarySpent)}</p>
            {!readOnly && <button onClick={onCreateBudget}>Create Budget</button>}
          </div>
        ) : (
          <>
            <p>
              <strong>Spent:</strong> {formatMoney(discretionarySpent)} / {formatMoney(budget)}
            </p>
            <div
              className="progress-bar-container"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(percentSpent, 100)}
            >
              <div
                className={`progress-bar ${isOver ? 'over-limit' : ''}`}
                style={{ width: `${barWidth}%` }}
              ></div>
              <span className="progress-percentage">{percentSpent}% Spent</span>
            </div>
            <p className={isOver || remaining < 0 ? 'overview-over' : ''} data-testid="remaining">
              {remaining < 0
                ? `Over budget by ${formatMoney(-remaining)}`
                : `Remaining: ${formatMoney(remaining)}`}
            </p>

            <button className="view-breakdown" onClick={() => setShowBreakdown(!showBreakdown)}>
              {showBreakdown ? 'Hide Breakdown' : 'View Breakdown'}
            </button>
            {showBreakdown && (
              <>
                <div className="category-breakdown" data-testid="breakdown">
                  {breakdown.top ? (
                    <p className="breakdown-summary" data-testid="breakdown-summary">
                      Largest category: <strong>{breakdown.top.name}</strong> — {formatMoney(breakdown.top.spent)} ({breakdown.top.percent}% of spending)
                    </p>
                  ) : (
                    <p className="overview-muted" data-testid="breakdown-empty">No spending yet.</p>
                  )}
                  {breakdown.rows.length > 0 && (
                    <table className="breakdown-table">
                      <thead>
                        <tr><th>Category</th><th>Spent</th><th>% of total</th><th>Budget</th></tr>
                      </thead>
                      <tbody>
                        {breakdown.rows.map((row) => (
                          <tr key={row.name} className={row.over ? 'over-budget' : ''} data-testid="breakdown-row">
                            <td>{row.name}</td>
                            <td>{formatMoney(row.spent)}</td>
                            <td>{row.percent}%</td>
                            <td>
                              {row.limit === null ? '—' : formatMoney(row.limit)}
                              {row.over && <span className="breakdown-over"> Over by {formatMoney(row.spent - row.limit)}</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr data-testid="breakdown-total">
                          <td>Total</td><td>{formatMoney(breakdown.total)}</td><td>{breakdown.total > 0 ? '100%' : '0%'}</td><td></td>
                        </tr>
                      </tfoot>
                    </table>
                  )}
                </div>
                {!readOnly && (
                  <button className="edit-button" onClick={onEditBudget}>
                    Edit
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>

      {/* Scheduled fixed bills (from Recurring Payments) - Personal Budget only */}
      {!space && <>
      <div className="overview-block">
        <h3>Fixed Monthly Expenses</h3>
        {fixedBills.length === 0 ? (
          <p className="overview-muted">
            No fixed payments are scheduled this month. Add rent, insurance, subscriptions and more under{' '}
            <Link to="/balances">Fixed Expenses</Link>.
          </p>
        ) : (
          <>
            <p>
              <strong>Total:</strong> <span data-testid="fixed-total">{formatMoney(fixedTotal)}</span> scheduled this month
            </p>
            <ul className="fixed-bill-list">
              {fixedBills.map((bill) => (
                <li key={bill._id} className="fixed-bill-item" data-testid="fixed-bill">
                  <span className="fixed-bill-name">{bill.name}</span>
                  <span className="fixed-bill-due">{dueText(bill)}</span>
                  <span className="fixed-bill-amount">{formatMoney(bill.scheduledTotal)}</span>
                  <span className={`fixed-bill-status ${bill.status}${bill.status === 'partial' ? ` ${bill.worst || ''}` : ''}`} data-testid="fixed-status">
                    {statusText(bill)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>


      </>}

      {!space && <>
      {/* Actual spending: discretionary + fixed payments the user confirmed as paid */}
      <div className="overview-total">
        <span>Total Spending</span>
        <strong data-testid="total-spending">{formatMoney(totalSpent)}</strong>
      </div>

      <p className="overview-muted overview-plan-note">Discretionary spending + fixed expenses you confirmed as paid</p>
      </>}
    </section>
  );
}

export default MonthlySpendingOverview;
