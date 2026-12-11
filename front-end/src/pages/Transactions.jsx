import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import EditTransaction from '../components/EditTransaction';
import AddTransaction from '../components/AddTransaction';
import { formatTransactionDate, lastDayOfMonth } from '../utils/date';
import { isInMonth } from '../utils/budget';
import MonthSelector from '../components/MonthSelector';
import { useBudgetSpace } from '../context/BudgetSpaceContext';
import './Transactions.css';

const NO_TRANSACTIONS = [];
const byNewestDate = (a, b) => new Date(b.date) - new Date(a.date);

function Transactions() {
  const { activeId, activeSpace, readOnly, monthDate, isCurrentMonth } = useBudgetSpace();
  const isPersonal = !!activeSpace?.isDefault; // the Personal Budget is shown one month at a time
  // The list is stored with the id of the budget it was loaded for, so an answer for a previous
  // budget is never shown (or edited) under the one now selected.
  const [loadedList, setLoadedList] = useState({ spaceId: null, items: [] });
  const allTransactions = useMemo(() => (loadedList.spaceId === activeId ? loadedList.items : NO_TRANSACTIONS), [loadedList, activeId]);
  const transactions = useMemo(
    () => (isPersonal ? allTransactions.filter((t) => isInMonth(t.date, monthDate.getFullYear(), monthDate.getMonth())) : allTransactions),
    [allTransactions, isPersonal, monthDate]
  );
  const setTransactions = (update) =>
    setLoadedList((prev) => (prev.spaceId === activeId
      ? { ...prev, items: typeof update === 'function' ? update(prev.items) : update }
      : prev));
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [editTransaction, setEditTransaction] = useState(null);
  const [showAddTransaction, setShowAddTransaction] = useState(false);
  const navigate = useNavigate();

  const userId = localStorage.getItem('id');
  const token = localStorage.getItem('token');

  useEffect(() => {
    if (!userId || !token) {
        console.error('Missing userId or token');
        return undefined;
    }
    if (!activeId) return undefined;
    let cancelled = false;

    fetch(`http://localhost:3001/api/transactions?budgetSpaceId=${activeId}`, {
        headers: { Authorization: `Bearer ${token}` },
    })
        .then((response) => {
            if (!response.ok) {
                throw new Error(`Error ${response.status}: ${response.statusText}`);
            }
            return response.json();
        })
        .then((data) => {
            if (!Array.isArray(data)) {
                throw new Error('Invalid response: Expected an array of transactions');
            }
            if (!cancelled) setLoadedList({ spaceId: activeId, items: data.sort(byNewestDate) });
        })
        .catch((err) => console.error('Error fetching transactions:', err));
    return () => { cancelled = true; };
}, [userId, token, activeId]);

  // The category list and the filtered list are derived from `transactions`, so any
  // add / edit / delete updates them automatically.
  const categories = useMemo(
    () => ['All', ...new Set(transactions.map((t) => t.category))],
    [transactions]
  );
  // If the selected category no longer has any transactions (e.g. its last one was deleted
  // or re-categorised), fall back to showing everything.
  const activeCategory = categories.includes(selectedCategory) ? selectedCategory : 'All';
  const filteredTransactions =
    activeCategory === 'All'
      ? transactions
      : transactions.filter((t) => t.category === activeCategory);

  const handleCategoryChange = (event) => setSelectedCategory(event.target.value);

  // Archived budgets are read-only: no editing.
  const handleTransactionClick = (transaction) => { if (!readOnly) setEditTransaction(transaction); };

  const handleNewTransaction = ({ transaction: newTransaction }) => {
    setTransactions((prev) => [newTransaction, ...prev].sort(byNewestDate));
  };

  const handleUpdateTransaction = ({ transaction: updatedTransaction }) => {
    setTransactions((prev) =>
      prev
        .map((t) => (t._id === updatedTransaction._id ? updatedTransaction : t))
        .sort(byNewestDate)
    );
  };

  const handleDeleteTransaction = (id) => {
    setTransactions((prev) => prev.filter((t) => t._id !== id));
  };

  return (
    <div className="transactions-page">
      <div className="transactions-header">
        <button className="back-button" onClick={() => navigate('/')}>
          ← Back
        </button>
        <h2>Transactions</h2>
        {!readOnly && (
          <button id="add-transaction-button" onClick={() => setShowAddTransaction(true)}>
            +
          </button>
        )}
      </div>
      {isPersonal && <MonthSelector />}
      {activeSpace && !activeSpace.isDefault && (
        <p className="overview-muted" data-testid="transactions-budget-name" style={{ textAlign: 'center' }}>
          {activeSpace.name}{readOnly ? ' (archived, read-only)' : ''}
        </p>
      )}

      {/* Existing render logic remains the same */}
      <div className="filter-section">
        <label htmlFor="categoryFilter">Filter by Category:</label>
        <select
          id="categoryFilter"
          value={activeCategory}
          onChange={handleCategoryChange}
          className="category-filter"
        >
          {categories.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </select>
      </div>

      {filteredTransactions.length === 0 ? (
        <p className="no-transactions-message">No transactions found.</p>
      ) : (
        <ul className="transaction-list1">
          {filteredTransactions.map((transaction) => (
            <li
              key={transaction._id}
              className="transaction-card"
              onClick={() => handleTransactionClick(transaction)}
            >
              <div className="card-header">
                <span className="merchant">{transaction.merchant}</span>
                <span className="amount">${transaction.amount.toFixed(2)}</span>
              </div>
              <div className="card-details">
                <span className="category">{transaction.category}</span>
                <span className="date">{formatTransactionDate(transaction.date)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editTransaction && (
        <EditTransaction
          transaction={editTransaction}
          onUpdateTransaction={handleUpdateTransaction}
          onClose={() => setEditTransaction(null)}
          onDeleteTransaction={handleDeleteTransaction}
        />
      )}

      {showAddTransaction && (
        <AddTransaction
          defaultDate={isPersonal && !isCurrentMonth ? lastDayOfMonth(monthDate.getFullYear(), monthDate.getMonth()) : undefined}
          onAddTransaction={handleNewTransaction}
          onClose={() => setShowAddTransaction(false)}
        />
      )}
    </div>
  );
}

export default Transactions;