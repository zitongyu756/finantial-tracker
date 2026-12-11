import React from 'react';
import './BudgetSpaces.css';
import { useBudgetSpace } from '../context/BudgetSpaceContext';

// Previous / next month arrows and a "This Month" shortcut for the Personal Budget. The next arrow is disabled
// on the current month, so future months cannot be opened.
function MonthSelector() {
  const { monthDate, isCurrentMonth, prevMonth, nextMonth, thisMonth } = useBudgetSpace();
  const label = monthDate.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  return (
    <div className="month-selector" data-testid="month-selector">
      <button type="button" onClick={prevMonth} aria-label="Previous month" data-testid="month-prev">‹</button>
      <span className="month-selector-label" data-testid="month-label">{label}</span>
      <button type="button" onClick={nextMonth} disabled={isCurrentMonth} aria-label="Next month" data-testid="month-next">›</button>
      {!isCurrentMonth && (
        <button type="button" className="month-selector-today" onClick={thisMonth} data-testid="month-today">This Month</button>
      )}
    </div>
  );
}

export default MonthSelector;
