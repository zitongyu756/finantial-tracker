import React, { useState } from 'react';
import './SetBudget.css';
import './BudgetSpaces.css';
import { useBudgetSpace } from '../context/BudgetSpaceContext';

const TYPE_LABEL = { monthly: 'Monthly', project: 'Project' };

// Rename, archive, restore and permanently delete budgets. The Personal Budget can only be renamed.
function ManageBudgetsModal({ onClose }) {
  const { activeSpaces, archivedSpaces, rename, archive, restore, remove, switchTo } = useBudgetSpace();
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null); // the space awaiting confirmation

  const run = async (action) => {
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const saveName = (space) => run(async () => {
    await rename(space.id, { name: draft });
    setEditingId(null);
  });

  const row = (space) => (
    <li key={space.id} data-testid="manage-row">
      {editingId === space.id ? (
        <>
          <input type="text" value={draft} maxLength={60} onChange={(e) => setDraft(e.target.value)} aria-label="Budget name" />
          <button type="button" disabled={busy} onClick={() => saveName(space)}>Save</button>
          <button type="button" disabled={busy} onClick={() => setEditingId(null)}>Cancel</button>
        </>
      ) : (
        <>
          <span className="space-name">
            {space.name} <span className="space-meta">{space.isDefault ? 'Default · ' : ''}{TYPE_LABEL[space.type]}</span>
          </span>
          {space.status === 'active' && (
            <button type="button" disabled={busy} onClick={() => { setEditingId(space.id); setDraft(space.name); }}>Rename</button>
          )}
          {space.status === 'active' && !space.isDefault && (
            <button type="button" disabled={busy} onClick={() => run(() => archive(space.id))}>Archive</button>
          )}
          {space.status === 'archived' && (
            <>
              <button type="button" disabled={busy} onClick={() => { switchTo(space.id); onClose(); }}>View</button>
              <button type="button" disabled={busy} onClick={() => run(() => restore(space.id))}>Restore</button>
            </>
          )}
          {!space.isDefault && (
            <button type="button" className="danger-button" disabled={busy} onClick={() => setConfirmDelete(space)}>Delete</button>
          )}
        </>
      )}
    </li>
  );

  return (
    <>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Manage Budgets">
        <div className="modal-content">
          <h2>Manage Budgets</h2>
          <h3 className="modal-section-title">Active</h3>
          <ul className="manage-budgets-list">{activeSpaces.map(row)}</ul>
          <h3 className="modal-section-title">Archived</h3>
          {archivedSpaces.length === 0 ? (
            <p className="budget-modal-hint">No archived budgets.</p>
          ) : (
            <>
              <p className="budget-modal-hint">Archived budgets keep their data but are read-only until restored.</p>
              <ul className="manage-budgets-list" data-testid="archived-list">{archivedSpaces.map(row)}</ul>
            </>
          )}
          {error && <p className="budget-error" role="alert">{error}</p>}
          <div className="modal-actions">
            <button type="button" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>

      {confirmDelete && (
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="delete-budget-title" style={{ zIndex: 1100 }}>
          <div className="modal-content">
            <h2 id="delete-budget-title">Delete Budget?</h2>
            <p>
              Are you sure you want to permanently delete “{confirmDelete.name}”? This will permanently delete its
              transactions, categories, budget settings and all other data belonging to this budget. This cannot be undone.
            </p>
            <div className="modal-actions">
              <button type="button" disabled={busy} onClick={() => setConfirmDelete(null)}>Keep Budget</button>
              <button
                type="button"
                className="danger-button"
                disabled={busy}
                onClick={() => run(async () => { await remove(confirmDelete.id); setConfirmDelete(null); })}
              >
                {busy ? 'Deleting…' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default ManageBudgetsModal;
