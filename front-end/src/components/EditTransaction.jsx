import React, { useState } from 'react';
import './EditTransaction.css';
import axios from 'axios';
import CategoryDropdown from './categoryDropdown';
import { FaTrash } from 'react-icons/fa';
import { toDateInputValue } from '../utils/date';

function EditTransaction({ transaction, onUpdateTransaction, onClose, onDeleteTransaction }) {
  const BASE_URL = process.env.REACT_APP_SERVER_HOSTNAME;

  const [updatedTransaction, setUpdatedTransaction] = useState({
    ...transaction,
    _id: transaction._id,
    merchant: transaction.merchant || '',
    category: transaction.category || '',
    amount: transaction.amount.toString(),
    // keep the transaction's original calendar date (not reset to today)
    date: toDateInputValue(transaction.date),
  });

  const handleInputChange = (name, value) => {
    setUpdatedTransaction(prev => ({
      ...prev,
      [name]: value
    }));
  };

  const handleUpdateTransaction = async () => {
    const userId = localStorage.getItem('id');
    const { _id, merchant, category, amount, date } = updatedTransaction;
    const headers = { Authorization: `Bearer ${localStorage.getItem('token')}` };
  
    if (!merchant?.trim()) return alert('Please enter a merchant name.');
    if (!category?.trim()) return alert('Please select a category.');
    if (!amount || amount <= 0) return alert('Please enter a valid amount.');
    if (!date?.trim()) return alert('Please select a date.');
  
    try {
      const response = await axios.put(
        `${BASE_URL}/api/transactions/${_id}`,
        {
          userId,
          merchant,
          category,
          amount: parseFloat(amount),
          date, // YYYY-MM-DD exactly as chosen; no timezone conversion
        },
        { headers }
      );
  
      onUpdateTransaction({ transaction: response.data.transaction });
  
      onClose();
    } catch (err) {
      console.error('Error updating transaction:', err.response?.data || err.message);
      alert('Failed to update transaction. Please try again.');
    }
  };

  const handleDeleteTransaction = async () => {
    const userId = localStorage.getItem('id');
    const headers = { Authorization: `Bearer ${localStorage.getItem('token')}` };

    try {
      // The server refunds any linked account itself.
      await axios.delete(`${BASE_URL}/api/transactions/${transaction._id}`, {
        headers,
        data: { userId }
      });

      onDeleteTransaction(transaction._id);
      onClose();
    } catch (err) {
      console.error("Error deleting transaction:", err);
      alert('Failed to delete transaction. Please try again.');
    }
  };

  return (
    <div className="modal">
      <div className="modal-content">
        <FaTrash
          className="trash-icon"
          onClick={handleDeleteTransaction}
          title="Delete Transaction"
        />
        <h2>Edit Transaction</h2>
        <label>
          Merchant:
          <input
            type="text"
            name="merchant"
            value={updatedTransaction.merchant}
            onChange={(e) => handleInputChange('merchant', e.target.value)}
          />
        </label>
        <label>
          Category:
          <CategoryDropdown
            selectedCategory={updatedTransaction.category}
            onChange={(value) => handleInputChange('category', value)}
            allowCustom={true}
          />
        </label>
        <label>
          Amount:
          <input
            type="number"
            name="amount"
            value={updatedTransaction.amount}
            onChange={(e) => handleInputChange('amount', e.target.value)}
          />
        </label>
        <label>
          Date:
          <input
            type="date"
            name="date"
            value={updatedTransaction.date}
            onChange={(e) => handleInputChange('date', e.target.value)}
          />
        </label>
        <button className="button" onClick={handleUpdateTransaction}>
          Save
        </button>
        <button className="button cancel-button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export default EditTransaction;