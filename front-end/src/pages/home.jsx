import React, { useState, useEffect, useMemo } from 'react';
import Header from '../components/header';
import MonthlySpendingOverview from '../components/MonthlySpendingOverview';
import Notifications from '../components/notifications.jsx';
import AddTransaction from '../components/AddTransaction';
import SetBudget from '../components/SetBudget';
import EditBudget from '../components/EditBudget'; 
import './home.css';
import { Link } from 'react-router-dom';
import { formatTransactionDate, todayLocal, lastDayOfMonth } from '../utils/date';
import { summarizeMonth, paymentReminders, isInMonth } from '../utils/budget';
import MonthSelector from '../components/MonthSelector';
import { useBudgetSpace } from '../context/BudgetSpaceContext';
import { fetchMonthOccurrences, confirmPaid, markNotPaid, cancelFixedExpense } from '../utils/paymentApi';

const EMPTY = { key: null, transactions: [], monthlyLimit: 0, limitAvailable: true, categoryLimits: {}, categories: [], occurrences: [] };
const newestFirst = (a, b) => new Date(b.date) - new Date(a.date);

function Home() {
    const { activeId, activeSpace, readOnly, monthDate, monthKey, isCurrentMonth } = useBudgetSpace();
    const isPersonal = !!activeSpace?.isDefault;
    const isProject = activeSpace?.type === 'project';
    // The Personal Budget is shown one month at a time; what is loaded is keyed by budget AND month.
    const viewKey = isPersonal ? `${activeId}:${monthKey}` : String(activeId);
    const shownMonth = isPersonal ? monthDate : new Date(); // other budgets always use the current month (projects: all time)

    // Everything shown for a budget is loaded together and stored WITH the id of the budget it
    // belongs to. Anything whose id is not the active budget is never displayed or modified, so a
    // slow answer for a previous budget cannot show up under the one now on screen.
    const [data, setData] = useState(EMPTY);
    const loaded = data.key === viewKey;
    const { transactions, monthlyLimit, limitAvailable, categoryLimits, categories, occurrences } = loaded ? data : EMPTY;

    const [showAddTransaction, setShowAddTransaction] = useState(false);
    const [showSetBudget, setShowSetBudget] = useState(false);
    const [showEditBudget, setShowEditBudget] = useState(false); 

    const userId = localStorage.getItem('id');

    // Everything on the overview is derived from state, so it updates whenever a
    // transaction, the budget or the recurring bills change. Projects add up over their whole life.
    const summary = useMemo(
      () => summarizeMonth({ transactions, occurrences, monthlyLimit, now: shownMonth, today: todayLocal(), allTime: isProject }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [transactions, occurrences, monthlyLimit, isProject, viewKey]
    );
    const reminders = useMemo(() => paymentReminders(occurrences, todayLocal()), [occurrences]);
    const currentBudget = useMemo(
      () => ({
        monthlyLimit,
        categories: Object.keys(categoryLimits).map((name) => ({ name, limit: categoryLimits[name] })),
      }),
      [monthlyLimit, categoryLimits]
    );

    useEffect(() => {
      if (!userId) {
          console.error('No logged-in user found');
          return undefined;
      }
      if (!activeId) return undefined;

      let cancelled = false; // set when the user switches budgets: this load's answer is then discarded
      const token = localStorage.getItem('token');
      const headers = { Authorization: `Bearer ${token}` };
      const getJson = (url) =>
          fetch(url, { headers }).then((response) => {
              if (!response.ok) {
                  throw new Error(`Error ${response.status}: ${response.statusText}`);
              }
              return response.json();
          });

      Promise.all([
          getJson(`http://localhost:3001/api/transactions?budgetSpaceId=${activeId}`),
          // Past months use the limits that were in force then (saved history); the current month uses today's.
          getJson(`http://localhost:3001/api/budget-limits?budgetSpaceId=${activeId}&today=${todayLocal()}${isPersonal && !isCurrentMonth ? `&month=${monthKey}` : ''}`),
          getJson(`http://localhost:3001/api/categories?budgetSpaceId=${activeId}`), // this budget's own categories
          // This month's fixed-expense payments for the LOCAL month: Personal Budget only.
          isPersonal ? fetchMonthOccurrences(monthDate, todayLocal()) : Promise.resolve([]),
      ])
          .then(([txData, limitData, categoryData, occurrenceList]) => {
              if (cancelled) return;
              const limits = (limitData.categories || []).reduce((acc, category) => {
                  acc[category.name] = category.limit;
                  return acc;
              }, {});
              setData({
                  key: viewKey,
                  transactions: (Array.isArray(txData) ? txData : []).sort(newestFirst),
                  monthlyLimit: Number(limitData.monthlyLimit) || 0,
                  limitAvailable: limitData.available !== false,
                  categoryLimits: limits,
                  categories: (Array.isArray(categoryData) ? categoryData : []).map((c) => c.name),
                  occurrences: Array.isArray(occurrenceList) ? occurrenceList : [],
              });
          })
          .catch((err) => {
              console.error('Error loading budget:', err);
              if (!cancelled) setData({ ...EMPTY, key: viewKey });
          });

      return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, activeId, isPersonal, viewKey]);

    // Switching budgets closes any open form: it belonged to the budget that was on screen.
    useEffect(() => {
      setShowAddTransaction(false);
      setShowSetBudget(false);
      setShowEditBudget(false);
    }, [activeId]);

    // Apply a change only if the data on screen still belongs to the budget and month the change was made in.
    const updateData = (key, change) =>
      setData((prev) => (prev.key === key ? { ...prev, ...change(prev) } : prev));

    // --- Fixed-expense payment confirmation (Personal Budget) -----------------------------
    // Every action sends the request first and updates state from the server's answer, so the
    // reminders, overview, Total Spending and transaction list always agree with the database.
    const replaceOccurrence = (updated) =>
      updateData(viewKey, (prev) => ({ occurrences: prev.occurrences.map((o) => (o.key === updated.key ? updated : o)) }));

    const handlePaid = async (occ) => {
      const { occurrence, transaction } = await confirmPaid(occ, todayLocal());
      replaceOccurrence(occurrence);
      updateData(viewKey, (prev) => ({
        transactions: [transaction, ...prev.transactions.filter((t) => t._id !== transaction._id)].sort(newestFirst),
      }));
    };
    const handleNotPaid = async (occ) => {
      const { occurrence } = await markNotPaid(occ, todayLocal());
      replaceOccurrence(occurrence);
    };
    const handleCancelExpense = async (occ) => {
      await cancelFixedExpense(occ.recurringPaymentId, todayLocal());
      // The server removed the expense and its unpaid payments; reload what remains (paid history).
      const list = await fetchMonthOccurrences(monthDate, todayLocal());
      updateData(viewKey, () => ({ occurrences: list }));
    };

    // SetBudget and EditBudget both call this with ONE object: { monthlyLimit, categories }.
    const handleBudgetSet = (updatedBudget) => {
      if (updatedBudget) {
        const newCategoryLimits = (updatedBudget.categories || []).reduce((acc, category) => {
            acc[category.name] = category.limit;
            return acc;
        }, {});
        updateData(viewKey, () => ({
          monthlyLimit: Number(updatedBudget.monthlyLimit) || 0,
          categoryLimits: newCategoryLimits,
        }));
      }
      setShowSetBudget(false);
      setShowEditBudget(false);
    };

    return (
        <div className="home-container">
            {/* Updated Header */}
            <Header />
            {isPersonal && <MonthSelector />}

            {readOnly && (
                <p className="budget-readonly-banner" data-testid="readonly-banner">
                    This budget is archived and read-only. Restore it from Manage Budgets to make changes.
                </p>
            )}

            {!loaded ? (
                // Nothing from the previous budget is shown while the new one loads.
                <section className="budget-overview" data-testid="budget-loading">
                    <p className="overview-muted">Loading budget…</p>
                </section>
            ) : (
            <>
            {/* Monthly Spending Overview (Personal Budget: full layout; custom budgets: spending only) */}
            <MonthlySpendingOverview
                summary={summary}
                space={isPersonal ? null : activeSpace}
                // limits can only be changed for the current month; past months keep what they had
                readOnly={readOnly || (isPersonal && !isCurrentMonth)}
                limitsUnavailable={isPersonal && !isCurrentMonth && !limitAvailable}
                categoryLimits={categoryLimits}
                categories={categories}
                onCreateBudget={() => setShowSetBudget(true)}
                onEditBudget={() => setShowEditBudget(true)}
            />

            {/* Notifications: payment reminders and budget alerts belong to the Personal Budget */}
            {isPersonal && isCurrentMonth && (
            <Notifications 
                categoryLimits={categoryLimits} 
                transactions={summary.discretionaryTransactions} 
                paymentReminders={reminders}
                onPaid={handlePaid}
                onNotPaid={handleNotPaid}
                onCancelExpense={handleCancelExpense}
            />
            )}

            {/* Transactions Section */}
            <section className="transactions">
                <div className="transactions-header">
                    <Link to="/transactions" className="transactions-link">
                        <h2>Transactions</h2>
                    </Link>
                    {!readOnly && (
                    <button
                        id="add-transaction-button"
                        onClick={() => setShowAddTransaction(true)}
                    >
                        +
                    </button>
                    )}
                </div>
                <ul className="transaction-list">
                  {(isPersonal ? transactions.filter((t) => isInMonth(t.date, monthDate.getFullYear(), monthDate.getMonth())) : transactions).slice(0, 5).map((transaction) => (
                      <li key={transaction._id || transaction.id} className="transaction-item">
                          <span>{transaction.merchant || 'Unknown Merchant'}</span>
                          <span>{transaction.category || 'Uncategorized'}</span>
                          <span>
                              $
                              {transaction.amount !== undefined && transaction.amount !== null
                                  ? transaction.amount.toFixed(2)
                                  : '0.00'}
                          </span>
                          <span>
                              {transaction.date
                                  ? formatTransactionDate(transaction.date)
                                  : 'No Date'}
                          </span>
                      </li>
                  ))}
              </ul>
            </section>
            </>
            )}

            {showAddTransaction && (
              <AddTransaction
                  defaultDate={isPersonal && !isCurrentMonth ? lastDayOfMonth(monthDate.getFullYear(), monthDate.getMonth()) : undefined}
                  onAddTransaction={({ transaction: newTransaction }) => {
                      // Add the saved transaction to state: the list, total, budget
                      // breakdown and notifications all derive from it and re-render.
                      if (String(newTransaction.budgetSpaceId) !== activeId) return;
                      updateData(viewKey, (prev) => ({
                          transactions: [newTransaction, ...prev.transactions].sort(newestFirst),
                          // a category created while adding this expense
                          categories: prev.categories.includes(newTransaction.category) ? prev.categories : [...prev.categories, newTransaction.category],
                      }));
                  }}
                  onClose={() => setShowAddTransaction(false)}
              />
          )}


            {showSetBudget && (
                <SetBudget
                    onSetBudget={handleBudgetSet}
                    onClose={() => setShowSetBudget(false)}
                />
            )}

            {showEditBudget && (
                <EditBudget
                    currentBudget={currentBudget}
                    onUpdateBudget={handleBudgetSet}
                    onClose={() => setShowEditBudget(false)}
                />
            )}
        </div>
    );
}

export default Home;
