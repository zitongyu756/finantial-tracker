import React, { useState } from 'react';
import './AddTransaction.css';
import axios from 'axios';
import CategoryDropdown from './categoryDropdown';
import { todayLocal } from '../utils/date';
import { useBudgetSpace } from '../context/BudgetSpaceContext';

// `defaultDate` (YYYY-MM-DD) is used instead of today when adding to a past month.
function AddTransaction({ onAddTransaction, onClose, defaultDate }) {
  const BASE_URL = process.env.REACT_APP_SERVER_HOSTNAME;
  const { activeId } = useBudgetSpace(); // new expenses go to the budget being viewed

  const [transaction, setTransaction] = useState({
    merchant: '',
    category: '',
    amount: '',
    date: defaultDate || todayLocal(), // default to today in the user's local timezone
  });

  const handleInputChange = (name, value) => {
    setTransaction((prev) => ({ ...prev, [name]: value }));
  };

  const handleAddTransaction = async () => {
    const userId = localStorage.getItem('id');
    const token = localStorage.getItem('token');

    if (!token) {
        alert('You must be logged in to perform this action.');
        return;
    }

    const { merchant, category, amount, date } = transaction;

    if (merchant && category && amount && date) {
        try {
            const response = await axios.post(
                `${BASE_URL}/api/transactions`,
                {
                    merchant,
                    category,
                    amount: parseFloat(amount),
                    date, // YYYY-MM-DD exactly as chosen; no timezone conversion
                    userId,
                    budgetSpaceId: activeId,
                },
                {
                    headers: { Authorization: `Bearer ${token}` },
                }
            );

            onAddTransaction(response.data);

            setTransaction({
                merchant: '',
                category: '',
                amount: '',
                date: defaultDate || todayLocal(),
            });
            onClose();
        } catch (error) {
            console.error('Error adding transaction:', error);
            alert('Failed to add transaction. Please try again.');
        }
    } else {
        alert('Please fill in all fields before submitting.');
    }
  };

  return (
    <div className="modal">
      <div className="modal-content">
        <h2>Add New Transaction</h2>
        <label>
          Merchant:
          <input
            type="text"
            name="merchant"
            value={transaction.merchant}
            onChange={(e) => handleInputChange('merchant', e.target.value)}
          />
        </label>
        <label>
          Category:
          <CategoryDropdown
            selectedCategory={transaction.category}
            onChange={(value) => handleInputChange('category', value)}
            allowCustom={true}
          />
        </label>
        <label>
          Amount:
          <input
            type="number"
            name="amount"
            value={transaction.amount}
            onChange={(e) => handleInputChange('amount', e.target.value)}
          />
        </label>
        <label>
          Date:
          <input
            type="date"
            name="date"
            value={transaction.date}
            onChange={(e) => handleInputChange('date', e.target.value)}
          />
        </label>
        <button className="button" onClick={handleAddTransaction}>
          Add
        </button>
        <button className="button cancel-button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export default AddTransaction;