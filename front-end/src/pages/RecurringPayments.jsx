import React, { useState, useEffect, useCallback } from 'react';
import './RecurringPayments.css';
import axios from 'axios';
import { FREQUENCY_OPTIONS, frequencyLabel } from '../utils/frequency';
import { todayLocal, formatDueDate, startDateForLegacyBill } from '../utils/date';
import { occurrenceState } from '../utils/budget';
import { fetchMonthOccurrences, markUnpaid, confirmPaid } from '../utils/paymentApi';
import MonthSelector from '../components/MonthSelector';
import { useBudgetSpace } from '../context/BudgetSpaceContext';

function RecurringPayments() {
  const { personal, monthDate } = useBudgetSpace(); // fixed expenses always belong to the Personal Budget; the month is the one selected
  const [payments, setPayments] = useState([]);
  const [categories, setCategories] = useState([]);
  const [occurrences, setOccurrences] = useState([]); // this month's individual payments
  const [busyKey, setBusyKey] = useState(null);
  const [showModal, setShowModal] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [currentPaymentIndex, setCurrentPaymentIndex] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const token = localStorage.getItem('token');
  const userId = localStorage.getItem('id');

  const BASE_URL = process.env.REACT_APP_SERVER_HOSTNAME;

  const emptyPayment = () => ({
    userId: userId || '',
    name: '',
    category: '',
    amount: '',
    frequency: 'monthly',
    startDate: todayLocal(),
  });

  const [newPayment, setNewPayment] = useState(emptyPayment);

  // Always reload from the server after a change so the due dates shown are the computed ones.
  const loadPayments = useCallback(async () => {
    try {
      const response = await axios.get(`${BASE_URL}/api/recurringbills/`, {
        headers: { Authorization: `Bearer ${token}` },
        params: { year: monthDate.getFullYear(), month: monthDate.getMonth() + 1, today: todayLocal() }, // the selected month
      });
      setPayments(response.data || []);
      setOccurrences(await fetchMonthOccurrences(monthDate, todayLocal())); // the selected month's payments, with their saved state
    } catch (error) {
      console.error('Failed to fetch recurring bills:', error);
      setError('Unable to fetch recurring payments.');
    }
  }, [BASE_URL, token, monthDate]);

  useEffect(() => {
    if (!token) {
      setError('User not authenticated.');
      return;
    }

    const fetchCategories = async () => {
      try {
        const response = await axios.get(`${BASE_URL}/api/categories`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        setCategories(response.data || []);
      } catch (err) {
        console.error('Error fetching categories:', err.message);
        setCategories([]);
      }
    };

    loadPayments();
    fetchCategories();
  }, [token, loadPayments]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setNewPayment({ ...newPayment, [name]: value });
  };

  const resetForm = () => {
    setNewPayment(emptyPayment());
    setShowModal(false);
    setIsEditing(false);
    setCurrentPaymentIndex(null);
    setErrorMessage('');
  };

  const handleAddOrEditPayment = async () => {
    setMessage('');
    setErrorMessage('');

    try {
      if (!token) throw new Error('User not authenticated.');
      if (!newPayment.name || !newPayment.category || !newPayment.amount || !newPayment.startDate) {
        setErrorMessage('All fields are required.');
        return;
      }

      const body = {
        name: newPayment.name,
        category: newPayment.category,
        amount: newPayment.amount,
        frequency: newPayment.frequency,
        startDate: newPayment.startDate,
      };
      const headers = { Authorization: `Bearer ${token}` };

      let response;
      if (isEditing && currentPaymentIndex !== null) {
        response = await axios.put(`${BASE_URL}/api/recurringbills/${newPayment._id}`, body, { headers, params: { today: todayLocal() } });
      } else {
        response = await axios.post(`${BASE_URL}/api/recurringbills`, { ...body, userId, today: todayLocal() }, { headers });
      }
      await loadPayments();

      setMessage(response.data.message || 'Operation successful.');
      resetForm();
    } catch (error) {
      const errorResponse = error.response?.data;
      if (errorResponse?.errors) {
        const formattedErrors = errorResponse.errors
          .map((e) => e.msg)
          .join('\n');
        setErrorMessage(formattedErrors);
      } else {
        setErrorMessage('An unexpected error occurred.');
        console.error(
          `Failed to ${isEditing ? 'update' : 'add'} payment:`,
          error.response?.data || error.message
        );
      }
    }
  };

  const handleEdit = (index) => {
    setCurrentPaymentIndex(index);
    const payment = payments[index];
    setNewPayment({
      ...payment,
      amount: String(payment.amount),
      // legacy bills have no start date yet: start from their day of the month
      startDate: payment.startDate || startDateForLegacyBill(payment.dueDate),
    });
    setIsEditing(true);
    setShowModal(true);
  };

  const handleDelete = async (id) => {
    try {
      await axios.delete(`${BASE_URL}/api/recurringbills/${id}`, {
        params: { today: todayLocal() },
        headers: { Authorization: `Bearer ${token}` },
      });
      await loadPayments();
    } catch (error) {
      console.error('Failed to delete payment:', error);
      setError('Unable to delete the payment.');
    }
  };

  const STATE_TEXT = { paid: 'Paid', dueToday: 'Due Today', overdue: 'Overdue', scheduled: 'Scheduled' };

  // Confirm a payment (this month's or an earlier month's): creates its transaction once, dated on its due date.
  const handlePay = async (occurrence) => {
    setBusyKey(occurrence.key);
    try {
      await confirmPaid(occurrence, todayLocal());
      await loadPayments();
    } catch (err) {
      setError(err.message || 'Unable to confirm the payment.');
    } finally {
      setBusyKey(null);
    }
  };

  // Undo a confirmed payment: the server removes its transaction and marks it unpaid again.
  const handleUndo = async (occurrence) => {
    setBusyKey(occurrence.key);
    try {
      await markUnpaid(occurrence, todayLocal());
      await loadPayments();
    } catch (err) {
      setError(err.message || 'Unable to mark the payment as unpaid.');
    } finally {
      setBusyKey(null);
    }
  };

  const describeSchedule = (payment) =>
    `${frequencyLabel(payment.frequency)} · Next due ${formatDueDate(payment.nextDue)}`;

  return (
    <div className="recurring-payments-container">
      <header className="recurring-header">
        <h1>Fixed Expenses</h1>
        <button onClick={() => setShowModal(true)} className="add-payment-btn">
          + Add New Payment
        </button>
      </header>

      <MonthSelector />

      <p className="fixed-expenses-note" data-testid="fixed-expenses-note">
        All fixed expenses are managed under your {personal?.name || 'Personal Budget'}.
      </p>

      <ul className="payments-list">
        {payments.length === 0 && (
          <p className="no-payments-message">No recurring payments found.</p>
        )}
        {payments.map((payment, index) => (
          <li key={payment._id || index} className="payment-item">
            <div className="payment-details">
              <p className="payment-name">
                {payment.name || 'Unnamed Payment'}
              </p>
              <p className="payment-category">
                {payment.category || 'Uncategorized'}
              </p>
              <p className="payment-amount">${payment.amount || '0.00'}</p>
              <p className="payment-due-date">
                {describeSchedule(payment)}
              </p>
              <ul className="payment-occurrences">
                {occurrences.filter((o) => o.recurringPaymentId === payment._id).map((o) => (
                  <li key={o.key} className="payment-occurrence" data-testid="occurrence">
                    <span>{formatDueDate(o.dueDate)}</span>
                    <span className={`fixed-bill-status ${occurrenceState(o, todayLocal())}`}>
                      {STATE_TEXT[occurrenceState(o, todayLocal())]}
                    </span>
                    {o.status === 'paid' && (
                      <button type="button" disabled={busyKey === o.key} onClick={() => handleUndo(o)}>
                        Mark as Unpaid
                      </button>
                    )}
                    {o.status !== 'paid' && o.dueDate < `${todayLocal().slice(0, 7)}-01` && ( // earlier months only; this month's payments are confirmed from the reminders
                      <button type="button" disabled={busyKey === o.key} onClick={() => handlePay(o)}>
                        Mark as Paid
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <div className="payment-buttons">
              <button
                className="edit-payment-btn"
                onClick={() => handleEdit(index)}
              >
                Edit
              </button>
              <button
                className="delete-payment-btn"
                onClick={() => handleDelete(payment._id)}
              >
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>

      {/* Payments of expenses that have since been removed (kept as history) */}
      {occurrences.some((o) => !payments.some((p) => p._id === o.recurringPaymentId)) && (
        <section className="removed-payments" data-testid="removed-payments">
          <h3>Payments of removed expenses</h3>
          <ul className="payment-occurrences">
            {occurrences.filter((o) => !payments.some((p) => p._id === o.recurringPaymentId)).map((o) => (
              <li key={o.key} className="payment-occurrence" data-testid="removed-occurrence">
                <span>{o.name} — ${o.amount} · {formatDueDate(o.dueDate)}</span>
                <span className={`fixed-bill-status ${occurrenceState(o, todayLocal())}`}>{STATE_TEXT[occurrenceState(o, todayLocal())]}</span>
                {o.status === 'paid' ? (
                  <button type="button" disabled={busyKey === o.key} onClick={() => handleUndo(o)}>Mark as Unpaid</button>
                ) : (
                  <button type="button" disabled={busyKey === o.key} onClick={() => handlePay(o)}>Mark as Paid</button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {showModal && (
        <div className="modal">
          <div className="modal-content">
            <h2>{isEditing ? 'Edit Payment' : 'Add New Payment'}</h2>
            <label>
              Name:
              <input
                type="text"
                name="name"
                value={newPayment.name}
                onChange={handleChange}
                placeholder="e.g., Rent"
              />
            </label>
            <label>
              Category:
              <select
                name="category"
                value={newPayment.category}
                onChange={handleChange}
              >
                <option value="">Select a category</option>
                {categories.map((category) => (
                  <option key={category._id} value={category.name}>
                    {category.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Amount ($):
              <input
                type="number"
                name="amount"
                value={newPayment.amount}
                onChange={handleChange}
                placeholder="e.g., 1500"
              />
            </label>
            <label>
              Frequency:
              <select
                name="frequency"
                value={newPayment.frequency}
                onChange={handleChange}
              >
                {FREQUENCY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              First Due Date:
              <input
                type="date"
                name="startDate"
                value={newPayment.startDate}
                onChange={handleChange}
              />
            </label>
            <div className="modal-buttons">
              <button onClick={handleAddOrEditPayment}>
                {isEditing ? 'Save Changes' : 'Add'}
              </button>
              <button onClick={resetForm}>Cancel</button>
            </div>
            {errorMessage && (
              <div className="error-message">
                <p>
                  {errorMessage.split('\n').map((msg, idx) => (
                    <span key={idx}>
                      {msg}
                      <br />
                    </span>
                  ))}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {message && <p className="info-message">{message}</p>}
    </div>
  );
}

export default RecurringPayments;
