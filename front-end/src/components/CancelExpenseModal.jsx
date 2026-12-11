import React from 'react';
import './SetBudget.css'; // reuses the app's existing .modal / .modal-content styles

// Asks for confirmation before a fixed expense is permanently deleted.
function CancelExpenseModal({ expenseName, busy, error, onKeep, onConfirm }) {
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="cancel-expense-title">
      <div className="modal-content">
        <h2 id="cancel-expense-title">Cancel Fixed Expense?</h2>
        <p>
          Are you sure you want to cancel this fixed expense{expenseName ? ` (${expenseName})` : ''}? This will
          permanently remove the recurring expense and stop all future payment reminders. Previously recorded
          payments will not be affected.
        </p>
        {error && <p className="budget-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onKeep} disabled={busy}>Keep Expense</button>
          <button type="button" className="danger-button" onClick={onConfirm} disabled={busy}>
            {busy ? 'Cancelling…' : 'Confirm Cancellation'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default CancelExpenseModal;
