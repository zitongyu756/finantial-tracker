import React, { useState } from 'react';
import './SetBudget.css';
import './BudgetSpaces.css';
import { useBudgetSpace } from '../context/BudgetSpaceContext';

// Create a Monthly or Project budget. Project dates are optional planning information.
function NewBudgetModal({ onClose }) {
  const { create } = useBudgetSpace();
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError('');
    if (!name.trim()) return setError('Enter a budget name.');
    if (!startDate || !endDate) return setError('Choose a start date and an end date.');
    if (endDate < startDate) return setError('The end date cannot be earlier than the start date.');
    setSaving(true);
    try {
      await create({ name: name.trim(), type: 'project', startDate, endDate });
      onClose(); // the new budget is now the active one
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  };

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="New Budget">
      <div className="modal-content">
        <h2>New Budget</h2>
        <label className="budget-modal-field">
          Budget name:
          <input type="text" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g., Japan trip" autoFocus />
        </label>
        <p className="budget-modal-hint">
          Personal Budget covers your monthly spending. Additional budgets are for time-bound projects, trips, or events.
        </p>
        <label className="budget-modal-field">
          Start date:
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </label>
        <label className="budget-modal-field">
          End date:
          <input type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} />
        </label>
        {error && <p className="budget-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="button" onClick={submit} disabled={saving}>{saving ? 'Creating…' : 'Create Budget'}</button>
        </div>
      </div>
    </div>
  );
}

export default NewBudgetModal;
