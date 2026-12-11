import React, { useEffect, useMemo, useState } from 'react';
import CancelExpenseModal from './CancelExpenseModal';
import { formatMoney, budgetAlerts } from '../utils/budget';
import { formatLongDate, todayLocal } from '../utils/date';
import { frequencyLabel } from '../utils/frequency';

function Notifications({
  categoryLimits = {}, transactions = [],
  paymentReminders = [], onPaid, onNotPaid, onCancelExpense,
}) {
  const [busyKey, setBusyKey] = useState(null);
  const [actionError, setActionError] = useState('');
  const [cancelTarget, setCancelTarget] = useState(null); // reminder whose cancel modal is open
  const [cancelError, setCancelError] = useState('');
  const [notifications, setNotifications] = useState({ subscriptions: [], upcomingBills: [] });
  const [expandedSections, setExpandedSections] = useState({
    budgetLimits: true,
    subscriptions: true,
    upcomingBills: true,
  });

  const userId = localStorage.getItem('id');

  // Subscriptions and upcoming bills come from the server (real fixed-expense data, Personal Budget).
  // Reload when spending changes or a payment is confirmed (a paid payment is no longer "upcoming").
  useEffect(() => {
    if (!userId) {
      console.error('No logged-in user found');
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`http://localhost:3001/api/notifications?today=${todayLocal()}`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
        });
        if (!response.ok) {
          console.error('Failed to fetch notifications:', response.status);
          return;
        }
        const data = await response.json();
        if (!cancelled) setNotifications({ subscriptions: data.subscriptions || [], upcomingBills: data.upcomingBills || [] });
      } catch (error) {
        console.error('Failed to fetch notifications:', error);
      }
    })();
    return () => { cancelled = true; };
  }, [userId, transactions, paymentReminders]);

  // Categories over their configured monthly limit (computed from the budget's real transactions).
  const budgetLimitAlerts = useMemo(() => budgetAlerts(transactions, categoryLimits), [transactions, categoryLimits]);

  // Run one reminder action; the buttons are disabled meanwhile so a double click sends one request.
  const act = async (reminder, action) => {
    setActionError('');
    setBusyKey(reminder.key);
    try {
      await action(reminder);
    } catch (error) {
      setActionError(error.message);
    } finally {
      setBusyKey(null);
    }
  };

  const confirmCancel = async () => {
    setCancelError('');
    setBusyKey(cancelTarget.key);
    try {
      await onCancelExpense(cancelTarget);
      setCancelTarget(null);
    } catch (error) {
      setCancelError(error.message);
    } finally {
      setBusyKey(null);
    }
  };

  const toggleSection = (section) => {
    setExpandedSections((prevSections) => ({
      ...prevSections,
      [section]: !prevSections[section],
    }));
  };

  return (
    <section className="notifications">
      <h2>Notifications</h2>
      {actionError && <p className="budget-error" role="alert">{actionError}</p>}
      {paymentReminders.length > 0 && (
        <ul className="payment-reminders" data-testid="payment-reminders">
          {paymentReminders.map((reminder) => (
            <li key={reminder.key} className="payment-reminder" data-testid="payment-reminder">
              <strong>{reminder.name} — {formatMoney(reminder.amount)}</strong>
              <div>Due: {formatLongDate(reminder.dueDate)}</div>
              <div>Have you paid {reminder.name}?</div>
              <div className="reminder-actions">
                <button type="button" disabled={busyKey === reminder.key} onClick={() => act(reminder, onPaid)}>Paid</button>
                <button type="button" disabled={busyKey === reminder.key} onClick={() => act(reminder, onNotPaid)}>Not Paid</button>
                <button
                  type="button"
                  className="danger-button"
                  disabled={busyKey === reminder.key}
                  onClick={() => { setCancelError(''); setCancelTarget(reminder); }}
                >
                  Cancel Payment
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {cancelTarget && (
        <CancelExpenseModal
          expenseName={cancelTarget.name}
          busy={busyKey === cancelTarget.key}
          error={cancelError}
          onKeep={() => setCancelTarget(null)}
          onConfirm={confirmCancel}
        />
      )}
      {(() => {
        const sections = [
          budgetLimitAlerts.length > 0 && 'budgetLimits',
          notifications.subscriptions.length > 0 && 'subscriptions',
          notifications.upcomingBills.length > 0 && 'upcomingBills',
        ].filter(Boolean);
        if (sections.length === 0 && paymentReminders.length === 0) {
          return <p className="notifications-empty" data-testid="all-caught-up">You're all caught up!</p>;
        }
        return (
      <ul>
        {/* Budget alerts: categories over their limit */}
        {budgetLimitAlerts.length > 0 && (
        <li onClick={() => toggleSection('budgetLimits')} data-testid="section-budget-alerts">
          Budget Alerts: {budgetLimitAlerts.length}
          {expandedSections.budgetLimits && (
            <ul className="expanded-section">
              {budgetLimitAlerts.map((alert) => (
                <li key={alert.name} className="expanded-section-item">
                  {alert.name}: {formatMoney(alert.spent)} spent of {formatMoney(alert.limit)} limit — over by {formatMoney(alert.overBy)} ({alert.percentSpent}% spent)
                </li>
              ))}
            </ul>
          )}
        </li>
        )}

        {/* Active subscriptions */}
        {notifications.subscriptions.length > 0 && (
        <li onClick={() => toggleSection('subscriptions')} data-testid="section-subscriptions">
          Subscriptions: {notifications.subscriptions.length}
          {expandedSections.subscriptions && (
            <ul className="expanded-section">
              {notifications.subscriptions.map((subscription) => (
                <li key={subscription.id} className="expanded-section-item">
                  {subscription.name} — {formatMoney(subscription.amount)} · {frequencyLabel(subscription.frequency)} · Next payment {subscription.daysUntilDue === 0 ? 'today' : formatLongDate(subscription.nextDue)}
                </li>
              ))}
            </ul>
          )}
        </li>
        )}

        {/* Unpaid fixed expenses due within the next 5 days (today's are in the reminders above) */}
        {notifications.upcomingBills.length > 0 && (
        <li onClick={() => toggleSection('upcomingBills')} data-testid="section-upcoming-bills">
          Upcoming Bills: {notifications.upcomingBills.length}
          {expandedSections.upcomingBills && (
            <ul className="expanded-section">
              {notifications.upcomingBills.map((bill) => (
                <li key={bill.id} className="expanded-section-item">
                  {bill.name} — {formatMoney(bill.amount)} · Due in {bill.daysUntilDue} day(s) ({formatLongDate(bill.nextDue)})
                </li>
              ))}
            </ul>
          )}
        </li>
        )}
      </ul>
        );
      })()}
    </section>
  );
}

export default Notifications;
