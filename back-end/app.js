import express from 'express';
import morgan from 'morgan';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import mongoose from 'mongoose';
import { body, query, validationResult } from 'express-validator';
import jwt from 'jsonwebtoken';
import { authenticateToken, tokenBlacklist } from './middleware/auth.js';
 
//MOCK DATA
import budgetLimits from './mocks/budgetLimits.js';
import recurringBills from './mocks/recurringBills.js';
import transactionData from './mocks/transactionData.js';
import goals from './mocks/goals.js';
import { getNotifications } from './notifications.js';
 
import { fileURLToPath } from 'url';
import bcrypt from 'bcrypt'; // Import bcrypt for hashing passwords
 
// Import User and BudgetGoal models (lowercase filenames)
import User from './models/User.js';
import RecurringPayment from './models/RecurringPayment.js';
import router from './userRoutes.js';
import paymentRouter from './fixedPaymentRoutes.js';
import PaymentOccurrence from './models/PaymentOccurrence.js';
import BudgetSpace from './models/BudgetSpace.js';
import budgetSpaceRouter from './budgetSpaceRoutes.js';
import { BudgetSpaceError, ensurePersonalBudget, getOwnedSpace, inSpace, ensureLimitHistory, limitsForMonth } from './utils/budgetSpaces.js';
import { PaymentError, cancelExpense, snapshotPastMonths } from './utils/paymentOccurrences.js';
import { existsInMonth,
  FREQUENCIES, parseDateOnly, formatDateOnly, normalizeFrequency, todayString, nextOccurrence, daysUntil, describeBill,
} from './utils/schedule.js';
 
// import BudgetGoal from './models/budgetGoal.js';
 
dotenv.config({ silent: true });
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
 
/* Initialize Express App */
const app = express();
 
/* ======================= Middleware ======================= */
app.use(morgan('dev', { skip: (req, res) => process.env.NODE_ENV === 'test' }));
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
 
/* ======================= Data Storage ======================= */
// Temporary in-memory storage for accounts and debts
const accounts = [];
const debts = [];
 
// connect to the database
console.log('MongoDB URI:', process.env.MONGODB_URI);
 
mongoose
  .connect(process.env.MONGODB_URI)
  .then(() => console.log('Connected to MongoDB'))
  .catch((error) => console.error('MongoDB connection error:', error));
 
// Root Route
app.get('/', (req, res) => {
  res.send('Hello!');
});
 
// use the specialized routing files
app.use('/user', router); // all requests for /user/* will be handled by the user router
app.use('/api/budget-spaces', budgetSpaceRouter); // budget spaces: create, rename, archive, restore, delete
app.use('/api/payment-occurrences', paymentRouter); // user-confirmed payments of fixed expenses
/* ======================= Account Routes ======================= */
// Route to get all accounts
app.get('/api/accounts', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id, 'accounts');
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json(user.accounts);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
 
// Route to add a new account with express validator
app.post(
  '/api/accounts',
  authenticateToken,
  [
    body('type').notEmpty().withMessage('Account type is required'),
    body('amount')
      .isFloat({ min: 0 })
      .withMessage('Amount must be a positive number'),
    body('number').notEmpty().withMessage('Account number is required'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }
 
    const { type, amount, number } = req.body;
 
    try {
      const user = await User.findById(req.user.id);
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }
 
      const newAccount = { type, amount, number };
      user.accounts.push(newAccount);
      await user.save();
      res.status(201).json(newAccount);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);
 
// Route to edit an account by ID with express validator
app.put(
  '/api/accounts/:accountId',
  authenticateToken,
  [
    body('type').optional().notEmpty().withMessage('Account type is required'),
    body('amount')
      .optional()
      .isFloat({ min: 0 })
      .withMessage('Amount must be a positive number'),
    body('number')
      .optional()
      .notEmpty()
      .withMessage('Account number is required'),
  ],
  async (req, res) => {
    const { accountId } = req.params;
    const { type, amount, number } = req.body;
 
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }
 
    try {
      const user = await User.findById(req.user.id);
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }
 
      const account = user.accounts.id(accountId);
      if (!account) {
        return res.status(404).json({ error: 'Account not found' });
      }
 
      if (type) account.type = type;
      if (amount != null) account.amount = amount;
      if (number) account.number = number;
 
      await user.save();
      res.json(account);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);
 
// Route to delete an account by ID
app.delete('/api/accounts/:id', async (req, res) => {
  try {
    const accountId = req.params.id;
 
    const accountIdObject = new mongoose.Types.ObjectId(accountId);
 
    const user = await User.findOneAndUpdate(
      { 'accounts._id': accountIdObject },
      { $pull: { accounts: { _id: accountIdObject } } },
      { new: true }
    );
 
    if (!user) {
      return res.status(404).json({ message: 'Account not found' });
    }
 
    res.status(200).json({ message: 'Account deleted successfully' });
  } catch (err) {
    console.error('Error deleting account:', err);
    res.status(500).json({ message: 'Error deleting account' });
  }
});
 
/* ======================= Debt Routes ======================= */
 
// Route to get all debts
app.get('/api/debts', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id, 'debts');
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json(user.debts);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

const calculateDueDates = (startDate, schedule, totalPayments) => {
  const dueDates = [];
  const currentDate = new Date(startDate);
  for (let i = 0; i < totalPayments; i++) {
    dueDates.push({
      date: new Date(currentDate), 
      isPaid: false, 
    });

    // Increment the date based on the schedule
    if (schedule === 'Bi-weekly') currentDate.setDate(currentDate.getDate() + 14);
    if (schedule === 'Monthly') currentDate.setMonth(currentDate.getMonth() + 1);
    if (schedule === 'Annually') currentDate.setFullYear(currentDate.getFullYear() + 1);
  }
  return dueDates;
};
 
// Route to add a new debt with express validator
app.post(
  '/api/debts',
  authenticateToken,
  [
    body('type').notEmpty().withMessage('Debt type is required'),
    body('amount').isFloat({ min: 0 }).withMessage('Amount must be a positive number'),
    body('dueDate').notEmpty().withMessage('Due date is required'),
    body('paymentSchedule').notEmpty().withMessage('Payment schedule is required'),
    body('totalPayments').isInt({ min: 1 }).withMessage('Total payments must be a positive integer'),
  ],
  async (req, res) => {
    console.log('Request body:', req.body);

    const { type, amount, dueDate, paymentSchedule, totalPayments } = req.body;

    try {
      const user = await User.findById(req.user.id);
      if (!user) {
        console.error('User not found:', req.user.id);
        return res.status(404).json({ error: 'User not found' });
      }

      const dueDates = calculateDueDates(new Date(dueDate), paymentSchedule, parseInt(totalPayments, 10)).map((due) => ({
        date: new Date(due.date), 
        isPaid: Boolean(due.isPaid), 
      }));

      console.log('Calculated due dates:', dueDates);

      const paymentAmount = parseFloat(amount) / parseInt(totalPayments, 10);
      const newDebt = {
        type: type.toString(),
        amount: parseFloat(amount), 
        dueDate: new Date(dueDate), 
        paymentSchedule: paymentSchedule.toString(),
        dueDates, 
        paymentAmount,
      };

      console.log('New debt object:', newDebt);

      user.debts.push(newDebt);
      await user.save();

      console.log('Debt successfully added.');
      res.status(201).json(newDebt);
    } catch (error) {
      console.error('Error in POST /api/debts:', error.message);
      res.status(500).json({ error: error.message });
    }
  }
);
 
// Route to edit a debt by ID with express validator
app.put(
  '/api/debts/:debtId',
  authenticateToken,
  [
    body('type').optional().notEmpty().withMessage('Debt type is required'),
    body('amount')
      .optional()
      .isFloat({ min: 0 })
      .withMessage('Amount must be a positive number'),
    body('dueDate').optional().notEmpty().withMessage('Due date is required'),
    body('paymentSchedule')
      .optional()
      .notEmpty()
      .withMessage('Payment schedule is required'),
  ],
  async (req, res) => {
    const { debtId } = req.params;
    const { type, amount, dueDate, paymentSchedule } = req.body;
 
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }
 
    try {
      const user = await User.findById(req.user.id);
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }
 
      const debt = user.debts.id(debtId);
      if (!debt) {
        return res.status(404).json({ error: 'Debt not found' });
      }
 
      if (type) debt.type = type;

      if (amount != null || dueDate || paymentSchedule || req.body.totalPayments) {
        if (amount != null) debt.amount = amount;
        if (dueDate) debt.dueDate = dueDate;
        if (paymentSchedule) debt.paymentSchedule = paymentSchedule;
    
        const totalPayments = req.body.totalPayments || debt.dueDates.length;
    
        const newDueDates = calculateDueDates(debt.dueDate, debt.paymentSchedule, totalPayments);
        debt.dueDates = newDueDates;
        debt.paymentAmount = debt.amount / totalPayments;
      }
 
      await user.save();
      res.json(debt);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);

app.put(
  '/api/debts/:debtId/dueDates/:dateIndex',
  authenticateToken,
  [
    body('accountId')
      .optional({ values: 'falsy' })
      .isMongoId()
      .withMessage('Account ID must be a valid MongoDB ObjectId'),
    body('isUndo')
      .notEmpty()
      .withMessage('isUndo is required')
      .isBoolean()
      .withMessage('isUndo must be a boolean value'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { debtId, dateIndex } = req.params;
    const { accountId, isUndo } = req.body; 

    try {
      const user = await User.findById(req.user.id);
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }

      const debt = user.debts.id(debtId);
      if (!debt || !debt.dueDates[dateIndex]) {
        return res.status(404).json({ error: 'Debt or due date not found' });
      }

      // The account is optional; when given, its balance is adjusted as before.
      const account = accountId ? user.accounts.id(accountId) : null;
      if (accountId && !account) {
        return res.status(404).json({ error: 'Account not found' });
      }

      const paymentAmount = debt.paymentAmount;

      if (isUndo) {
        if (!debt.dueDates[dateIndex].isPaid) {
          return res.status(400).json({ error: 'This due date is not marked as paid.' });
        }
        if (account) account.amount += paymentAmount;
        debt.dueDates[dateIndex].isPaid = false;
      } else {
        if (debt.dueDates[dateIndex].isPaid) {
          return res.status(400).json({ error: 'This due date is already marked as paid.' });
        }
        if (account && account.amount < paymentAmount) {
          return res.status(400).json({ error: 'Insufficient funds in the account.' });
        }
        if (account) account.amount -= paymentAmount;
        debt.dueDates[dateIndex].isPaid = true;
      }

      await user.save();

      res.status(200).json({ debt, account });
    } catch (error) {
      console.error('Error updating due date:', error);
      res.status(500).json({ error: error.message });
    }
  }
);
 
// Route to delete a debt by ID
app.delete('/api/debts/:debtId', authenticateToken, async (req, res) => {
  const { debtId } = req.params;
 
  try {
    const debtIdObject = new mongoose.Types.ObjectId(debtId);
 
    const user = await User.findOneAndUpdate(
      { 'debts._id': debtIdObject },
      { $pull: { debts: { _id: debtIdObject } } },
      { new: true }
    );
 
    if (!user) {
      return res.status(404).json({ error: 'Debt not found' });
    }
 
    res.status(200).json({ message: 'Debt deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
 
/* ======================= Goal Routes ======================= */
 
app.get('/goals',authenticateToken, async (req, res) => {
  const { userId } = req.query;
 
  if (!userId) {
    return res.status(400).json({ message: 'User ID is required' });
  }
 
  try {
    const user = await User.findById(userId).select('goals');
    if (!user || !user.goals) {
      return res.status(404).json({ message: 'No goals found for this user' });
    }
 
    res.json(user.goals);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
 
// Create a new goal
app.post(
  '/goals',authenticateToken, 
  [
    body('userId').notEmpty().withMessage('User ID is required'),
    body('name').notEmpty().withMessage('Goal name is required'),
    body('targetAmount')
      .isNumeric()
      .withMessage('Target amount must be a number'),
    body('frequency').notEmpty().withMessage('Frequency is required'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }
 
    const { userId, name, targetAmount, frequency } = req.body;
 
    try {
      const user = await User.findById(userId);
      if (!user) {
        return res.status(404).json({ message: 'User not found' });
      }
 
      const newGoal = {
        _id: new mongoose.Types.ObjectId(),
        name,
        targetAmount,
        frequency,
        currentAmount: 0,
      };
 
      user.goals.push(newGoal);
      await user.save();
 
      res
        .status(201)
        .json({ message: 'Goal created successfully', goal: newGoal });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);
 

//update a goal
app.put('/goals/:goalId', authenticateToken, async (req, res) => {

  const { goalId } = req.params;
  const { userId, name, targetAmount, frequency, currentAmount } = req.body;
 
  if (!userId) {
    return res.status(400).json({ message: 'User ID is required' });
  }
 
  try {
    const user = await User.findOne({ _id: userId, 'goals._id': goalId });
    if (!user) {
      return res.status(404).json({ message: 'Goal not found' });
    }
 
    const goal = user.goals.id(goalId);
    if (name) goal.name = name;
    if (targetAmount) goal.targetAmount = targetAmount;
    if (frequency) goal.frequency = frequency;
    if (currentAmount !== undefined) goal.currentAmount = currentAmount;
 
    await user.save();
    res.status(200).json({ message: 'Goal updated successfully', goal });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
 
app.delete('/goals/:goalId', authenticateToken, async (req, res) => {
  const { goalId } = req.params;
  const userId = req.query.userId || req.headers['user-id'];
 
  console.log('Received userId:', userId, 'and goalId:', goalId);
 
  if (!userId) {
    return res.status(400).json({ message: 'User ID is required' });
  }
 
  try {
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
 
    const initialGoalCount = user.goals.length;
    user.goals = user.goals.filter((goal) => goal._id.toString() !== goalId);
 
    if (user.goals.length === initialGoalCount) {
      return res.status(404).json({ message: 'Goal not found' });
    }
 
    await user.save();
 
    res.status(200).json({ message: 'Goal deleted successfully' });
  } catch (error) {
    console.error('Error during goal deletion:', error);
    res.status(500).json({ error: error.message });
  }
});
 
// Link a transaction to a goal
app.post('/goals/:goalId/transactions', authenticateToken, async (req, res) => {
  const { goalId } = req.params;
  const { userId, transactionId, amount } = req.body;

  try {
      const user = await User.findOne({ _id: userId, 'goals._id': goalId });
      if (!user) {
          return res.status(404).json({ message: 'Goal not found' });
      }

      const goal = user.goals.id(goalId);
      const transaction = user.transactions.id(transactionId);
      if (!transaction) {
          return res.status(404).json({ message: 'Transaction not found' });
      }
      // Savings goals belong to the Personal Budget: only its transactions can be linked.
      if (transaction.budgetSpaceId && !(await BudgetSpace.exists({ _id: transaction.budgetSpaceId, userId, isDefault: true }))) {
          return res.status(400).json({ message: 'Only Personal Budget transactions can be linked to a savings goal.' });
      }

      goal.linkedTransactions.push({
          transactionId: transactionId,
          amount: amount
      });

      goal.currentAmount += Number(amount);

      await user.save();
      res.json({ 
          message: 'Transaction linked successfully', 
          goal,
          linkedTransaction: {
              transactionId,
              amount,
              merchant: transaction.merchant,
              date: transaction.date
          }
      });
  } catch (error) {
      console.error('Error linking transaction:', error);
      res.status(500).json({ error: error.message });
  }
});
 // Get linked transactions for a goal
 app.get('/goals/:goalId/transactions', authenticateToken, async (req, res) => {
  const { goalId } = req.params;
  const { userId } = req.query;

  try {
      const user = await User.findOne({ _id: userId, 'goals._id': goalId });
      if (!user) {
          return res.status(404).json({ message: 'Goal not found' });
      }

      const goal = user.goals.id(goalId);
      
      const linkedTransactionsWithDetails = goal.linkedTransactions.map(linked => {
          const transaction = user.transactions.id(linked.transactionId);
          return {
              ...linked.toObject(),
              merchant: transaction?.merchant,
              date: transaction?.date
          };
      });

      res.json(linkedTransactionsWithDetails);
  } catch (error) {
      console.error('Error fetching linked transactions:', error);
      res.status(500).json({ error: error.message });
  }
});

// Unlink transaction from goal

// Unlink transaction from goal
app.delete('/goals/:goalId/unlink/:transactionId',authenticateToken,  async (req, res) => {

  const { goalId, transactionId } = req.params;
  const { userId } = req.body;

  try {
      const user = await User.findById(userId);
      if (!user) {
          return res.status(404).json({ message: 'User not found' });
      }

      const goal = user.goals.id(goalId);
      if (!goal) {
          return res.status(404).json({ message: 'Goal not found' });
      }

      const linkedTransaction = goal.linkedTransactions.find(
          t => t.transactionId.toString() === transactionId
      );

      if (!linkedTransaction) {
          return res.status(404).json({ message: 'Linked transaction not found' });
      }

      goal.currentAmount = Math.max(0, goal.currentAmount - linkedTransaction.amount);

      goal.linkedTransactions = goal.linkedTransactions.filter(
          t => t.transactionId.toString() !== transactionId
      );

      await user.save();
      res.json({ 
          message: 'Transaction unlinked successfully', 
          goal 
      });
  } catch (error) {
      console.error('Error unlinking transaction:', error);
      res.status(500).json({ error: error.message });
  }
});
// Turns a budget-space problem (not found, archived) into an HTTP response. Returns true if it handled one.
const sendSpaceError = (res, error) => {
  if (error instanceof BudgetSpaceError) {
    res.status(error.status).json({ error: error.message });
    return true;
  }
  return false;
};

/* ======================= Transaction Routes ======================= */
// Route to get a budget space's transactions: ?budgetSpaceId=... (default: the Personal Budget).
// Always the logged-in user's data; a userId in the query is ignored.
app.get('/api/transactions', authenticateToken, [
  query('budgetSpaceId').optional().isMongoId().withMessage('Invalid budget ID'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const space = await getOwnedSpace(req.user.id, req.query.budgetSpaceId);
    const user = await User.findById(req.user.id).select('transactions');
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json((user.transactions || []).filter((t) => inSpace(t, space)));
  } catch (error) {
    if (sendSpaceError(res, error)) return;
    console.error('Error fetching transactions:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Route to add a new transaction
app.post('/api/transactions', authenticateToken, [
  body('merchant').notEmpty().withMessage('Merchant is required'),
  body('category').notEmpty().withMessage('Category is required'),
  body('amount').isFloat({ min: 0 }).withMessage('Amount must be a positive number'),
  body('date').isISO8601().toDate().withMessage('Invalid date format'),
  body('accountId').optional({ values: 'falsy' }).isMongoId().withMessage('Invalid account ID'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  // Always the logged-in user; the transaction goes to the chosen budget space (default: Personal).
  const userId = req.user.id;
  const { merchant, category, amount, date, accountId, budgetSpaceId } = req.body;

  try {
    const space = await getOwnedSpace(userId, budgetSpaceId, { write: true });
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // An account is optional. If one is supplied, keep its balance in sync.
    let account = null;
    if (accountId) {
      account = user.accounts.id(accountId);
      if (!account) {
        return res.status(404).json({ error: 'Account not found' });
      }
      account.amount -= amount;
    }

    // Store the calendar date at noon UTC so it shows as the same day in every timezone
    // (the PUT route below already does this).
    const transactionDate = new Date(date);
    transactionDate.setUTCHours(12, 0, 0, 0);

    const newTransaction = {
      merchant,
      category,
      amount,
      date: transactionDate,
      budgetSpaceId: space._id,
      _id: new mongoose.Types.ObjectId(),
    };
    if (account) newTransaction.accountId = accountId;

    user.transactions.push(newTransaction);
    await user.save();

    res.status(201).json({ transaction: newTransaction, ...(account && { updatedAccount: account }) });
  } catch (error) {
    if (sendSpaceError(res, error)) return;
    console.error('Error adding transaction:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});


app.put('/api/transactions/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id; // only the logged-in user's own transactions can be edited
  const { merchant, category, amount, date, accountId } = req.body;

  try {
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const transaction = user.transactions.id(id);
    if (!transaction) {
      return res.status(404).json({ error: 'Transaction not found.' });
    }
    // The budget that holds it must be active (archived budgets are read-only).
    await getOwnedSpace(userId, transaction.budgetSpaceId ? String(transaction.budgetSpaceId) : undefined, { write: true });

    // Accounts are optional. A transaction keeps its existing account link (if it has one)
    // unless the client explicitly supplies a different accountId.
    const originalAccountId = transaction.accountId;
    const originalAmount = transaction.amount;
    const newAmount = amount !== undefined ? parseFloat(amount) : originalAmount;
    const newAccountId = accountId || originalAccountId;

    if (accountId && !user.accounts.id(accountId)) {
      return res.status(404).json({ error: 'Account not found.' });
    }

    const originalAccount = originalAccountId ? user.accounts.id(originalAccountId) : null;
    const targetAccount = newAccountId ? user.accounts.id(newAccountId) : null;

    // Refund the old amount, then charge the new one (a no-op for transactions without an account).
    if (originalAccount) originalAccount.amount += originalAmount;
    if (targetAccount) targetAccount.amount -= newAmount;

    if (merchant) transaction.merchant = merchant;
    if (category) transaction.category = category;
    if (amount !== undefined) transaction.amount = parseFloat(amount);
    if (date) {
      const transactionDate = new Date(date);
      transactionDate.setUTCHours(12, 0, 0, 0);
      transaction.date = transactionDate;
    }
    if (accountId) transaction.accountId = accountId;

    await user.save();

    res.status(200).json({
      transaction,
      updatedAccounts: [originalAccount, targetAccount].filter((acc, index, self) =>
        acc && index === self.findIndex(a => a && a._id.toString() === acc._id.toString())
      ),
    });
  } catch (error) {
    if (sendSpaceError(res, error)) return;
    console.error('Error updating transaction:', error);
    res.status(500).json({ error: 'Internal server error', details: error.message });
  }
});

 
// Route to delete a transaction by ID
app.delete('/api/transactions/:id', authenticateToken, async (req, res) => {
  const { id } = req.params; 
  const userId = req.user.id; // only the logged-in user's own transactions can be deleted
 
  try {
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }
 
    const transactionIndex = user.transactions.findIndex(
      (t) => t._id.toString() === id
    );
    if (transactionIndex === -1) {
      return res.status(404).json({ error: 'Transaction not found.' });
    }
    // The budget that holds it must be active (archived budgets are read-only).
    const target = user.transactions[transactionIndex];
    await getOwnedSpace(userId, target.budgetSpaceId ? String(target.budgetSpaceId) : undefined, { write: true });
    const [removed] = user.transactions.splice(transactionIndex, 1);
    // Transactions created before accounts became optional may be linked to one; refund it.
    const linkedAccount = removed.accountId ? user.accounts.id(removed.accountId) : null;
    if (linkedAccount) linkedAccount.amount += removed.amount;
    await user.save();
 
    res.status(200).json({ message: 'Transaction deleted successfully.' });
  } catch (error) {
    if (sendSpaceError(res, error)) return;
    console.error('Error deleting transaction:', error);
    res.status(500).json({ error: 'Internal server error.' });
  }
});
 
/* ======================= Recurring Payments Routes ======================= */
 
// Optional query: ?year=2026&month=12 adds each bill's due dates inside that calendar month
// (`occurrences`); ?today=YYYY-MM-DD (the client's local date) is used for `nextDue`.
app.get('/api/recurringbills', authenticateToken, [
  query('year').optional().isInt({ min: 1900, max: 2200 }).withMessage('Invalid year.'),
  query('month').optional().isInt({ min: 1, max: 12 }).withMessage('Invalid month.'),
  query('today').optional().custom((v) => !!parseDateOnly(v)).withMessage('Invalid date.'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const userId = req.user.id;
  if (!userId) {
    return res.status(400).json({ error: 'User ID is required' });
  }
 
  try {
    console.log('Fetching recurring bills for user ID:', userId);
    const userRecurringBills = await RecurringPayment.find({ userId: userId });

    const hasMonth = req.query.year !== undefined && req.query.month !== undefined;
    const options = {
      today: req.query.today || todayString(),
      ...(hasMonth && { year: parseInt(req.query.year, 10), month: parseInt(req.query.month, 10) - 1 }),
    };
 
    // No bills is a normal state (e.g. a new user), not an error: return an empty list.
    // With a month, only expenses that existed by then (created in or before that month) are listed.
    const visible = hasMonth ? userRecurringBills.filter((bill) => existsInMonth(bill, options.year, options.month)) : userRecurringBills;
    res.status(200).json(visible.map((bill) => describeBill(bill, options)));
  } catch (error) {
    console.error('Error fetching recurring bills:', error);
    res.status(500).json({ message: error.message });
  }
});
 
app.put(
  '/api/recurringbills/:billId',
  authenticateToken,
  [
    body('name')
      .optional()
      .notEmpty()
      .withMessage('Name is required if provided'),
    body('category')
      .optional()
      .notEmpty()
      .withMessage('Category is required if provided'),
    body('amount')
      .optional()
      .isFloat({ min: 0 })
      .withMessage('Amount must be a positive number'),
    body('dueDate')
      .optional()
      .isInt({ min: 1, max: 31 })
      .withMessage('Due date must be between 1 and 31'),
    body('frequency')
      .optional({ values: 'falsy' })
      .isIn(FREQUENCIES)
      .withMessage(`Frequency must be one of: ${FREQUENCIES.join(', ')}`),
    body('startDate')
      .optional({ values: 'falsy' })
      .custom((v) => !!parseDateOnly(v))
      .withMessage('Start date must be a valid date (YYYY-MM-DD)'),
    query('today').optional().custom((v) => !!parseDateOnly(v)).withMessage('Invalid date.'),
  ],
  async (req, res) => {
    const userId = req.user.id; 
    const billId = req.params.billId;
 
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }
 
    try {
      const recurringBill = await RecurringPayment.findOne({
        _id: billId,
        userId: userId,
      });
 
      if (!recurringBill) {
        return res.status(404).json({ message: 'Recurring bill not found' });
      }
      // Keep earlier months as they were before this edit changes the amount, name or schedule.
      await snapshotPastMonths(recurringBill, req.query.today || todayString());
 
      const updatedFields = {
        name: req.body.name || recurringBill.name,
        category: req.body.category || recurringBill.category,
        amount: req.body.amount || recurringBill.amount,
        dueDate: req.body.dueDate || recurringBill.dueDate,
        frequency: req.body.frequency || recurringBill.frequency,
      };

      // The start date is the source of truth for the schedule; `dueDate` (day of month) follows it.
      // Only legacy bills (no start date) are still driven by `dueDate` alone.
      const start = req.body.startDate ? parseDateOnly(req.body.startDate) : null;
      if (start) {
        updatedFields.startDate = new Date(Date.UTC(start.y, start.m, start.d, 12));
        updatedFields.dueDate = start.d;
      } else if (recurringBill.startDate) {
        updatedFields.dueDate = recurringBill.dueDate;
      }
 
      Object.assign(recurringBill, updatedFields);
      await recurringBill.save();
      res.status(200).json(recurringBill);
    } catch (error) {
      console.error('Error updating recurring bill:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  }
);
 
const validateRecurringBill = [
  body('accountId').optional({ values: 'falsy' }).isMongoId().withMessage('Invalid account ID.'),
  body('name').notEmpty().withMessage('Name is required.'),
  body('category').notEmpty().withMessage('Category is required.'),
  body('amount').isFloat({ min: 0 }).withMessage('Amount must be positive.'),
  // A bill needs a start date (new) or a day of the month (legacy clients).
  body('dueDate')
    .optional({ values: 'falsy' })
    .isInt({ min: 1, max: 31 })
    .withMessage('Due date must be between 1 and 31.'),
  body('startDate')
    .optional({ values: 'falsy' })
    .custom((v) => !!parseDateOnly(v))
    .withMessage('Start date must be a valid date (YYYY-MM-DD).'),
  body('frequency')
    .optional({ values: 'falsy' })
    .isIn(FREQUENCIES)
    .withMessage(`Frequency must be one of: ${FREQUENCIES.join(', ')}.`),
  body().custom((b) => !!(b.startDate || b.dueDate)).withMessage('A start date is required.'),
];
 
app.post(
  '/api/recurringbills',
  authenticateToken,
  validateRecurringBill,
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }
 
      // Always the logged-in user: a userId in the request body is ignored, so nobody can
      // create expenses for someone else.
      const userId = req.user.id;
      const { accountId, name, category, amount, dueDate, frequency, startDate, budgetSpaceId } = req.body;
      console.log('Received request body:', req.body);

      // Fixed expenses belong to the Personal Budget only. A request naming any other budget is refused.
      const personal = await ensurePersonalBudget(userId);
      if (budgetSpaceId && String(budgetSpaceId) !== String(personal._id)) {
        return res.status(400).json({ error: 'Fixed expenses can only belong to your Personal Budget.' });
      }
 
      const user = await User.findById(userId);
      if (!user) {
        return res
          .status(404)
          .json({ error: `User with ID ${userId} not found.` });
      }
 
      const start = startDate ? parseDateOnly(startDate) : null;

      if (accountId) {
        const account = user.accounts.find(
          (acc) => acc._id.toString() === accountId
        );
        if (!account) {
          return res.status(404).json({
            error: `Account with ID ${accountId} not found for user ${userId}.`,
          });
        }
      }
 
      const newPayment = new RecurringPayment({
        userId,
        budgetSpaceId: personal._id,
        ...(accountId && { accountId }),
        name,
        category,
        amount,
        frequency: frequency || 'monthly',
        ...(start && { startDate: new Date(Date.UTC(start.y, start.m, start.d, 12)) }),
        dueDate: start ? start.d : dueDate,
        // The client's local date, so the creation month is the one the user was in.
        ...(parseDateOnly(req.body.today) && { createdAt: new Date(Date.UTC(parseDateOnly(req.body.today).y, parseDateOnly(req.body.today).m, parseDateOnly(req.body.today).d, 12)) }),
      });
 
      await newPayment.save();
      console.log('Recurring payment created:', newPayment);
 
      res.status(201).json(newPayment);
    } catch (error) {
      console.error('Error creating recurring payment:', error);
      res.status(500).json({ error: 'Internal server error.' });
    }
  }
);
// Cancel a fixed expense: owner only. Deletes the expense and its unpaid payments from the
// current month on; confirmed payments and their transactions are kept.
app.delete('/api/recurringbills/:id', authenticateToken, [
  query('today').optional().custom((v) => !!parseDateOnly(v)).withMessage('Invalid date.'),
], async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(404).json({ message: 'Recurring bill not found' });
  }
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const { removedOccurrences } = await cancelExpense({
      userId: req.user.id,
      recurringPaymentId: req.params.id,
      today: req.query.today || todayString(),
    });
    res.status(200).json({ message: 'Recurring bill deleted successfully', removedOccurrences });
  } catch (error) {
    if (error instanceof PaymentError) {
      return res.status(error.status).json({ message: 'Recurring bill not found' });
    }
    console.error('Error deleting recurring bill:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});
 
/* ======================= Budget Limits Routes ======================= */
// Budget limits of one budget space: ?budgetSpaceId=... (default: the Personal Budget).
// ?month=YYYY-MM (a PAST month, with ?today=YYYY-MM-DD the client's local date) returns the limits that were in
// force in that month; if none were recorded then, `available` is false (nothing is invented).
app.get('/api/budget-limits', authenticateToken, [
  query('budgetSpaceId').optional().isMongoId().withMessage('Invalid budget ID'),
  query('month').optional().matches(/^\d{4}-(0[1-9]|1[0-2])$/).withMessage('Invalid month'),
  query('today').optional().custom((v) => !!parseDateOnly(v)).withMessage('Invalid date.'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const space = await getOwnedSpace(req.user.id, req.query.budgetSpaceId);
    const currentMonth = (req.query.today || todayString()).slice(0, 7);
    await ensureLimitHistory(space, currentMonth);
    const { month } = req.query;
    if (month && month < currentMonth) {
      return res.json({ ...limitsForMonth(space, month), month });
    }
    res.json({
      monthlyLimit: space.budgetLimits?.monthlyLimit || 0,
      categories: (space.budgetLimits?.categories || []).map((c) => ({ name: c.name, limit: c.limit })),
      available: true,
    });
  } catch (error) {
    if (sendSpaceError(res, error)) return;
    console.error('Error fetching budget limits:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Saving applies from the current month on; earlier months keep the limits they had.
app.post('/api/budget-limits', authenticateToken, [
  body('budgetSpaceId').optional().isMongoId().withMessage('Invalid budget ID'),
  body('monthlyLimit').isFloat({ min: 0 }).withMessage('Monthly limit must be a positive number'),
  body('categories').isArray().withMessage('Categories must be an array'),
  body('today').optional().custom((v) => !!parseDateOnly(v)).withMessage('Invalid date.'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { monthlyLimit, categories, budgetSpaceId } = req.body;

  try {
    const space = await getOwnedSpace(req.user.id, budgetSpaceId, { write: true });
    const currentMonth = (req.body.today || todayString()).slice(0, 7);
    await ensureLimitHistory(space, currentMonth); // keep the previous limits as history before replacing them
    space.budgetLimits = { monthlyLimit, categories };
    space.limitHistory = [
      ...space.limitHistory.filter((entry) => entry.month !== currentMonth),
      { month: currentMonth, monthlyLimit, categories },
    ].sort((a, b) => a.month.localeCompare(b.month));
    await space.save();

    res.status(200).json({ message: 'Budget limits updated successfully.' });
  } catch (error) {
    if (sendSpaceError(res, error)) return;
    console.error('Error updating budget limits:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

 
/* ======================= Notification Routes ======================= */
// Personal Budget notifications (fixed expenses belong to the Personal Budget only).
//  - subscriptions: every active subscription (a fixed expense in the "Subscription" category) with its
//    amount, frequency and next unpaid payment date;
//  - upcomingBills: other fixed expenses whose next unpaid payment is due in 1-5 days. A payment due
//    TODAY is not "upcoming": it is handled by the Paid / Not Paid confirmation reminder.
// A subscription is listed once, under subscriptions, so nothing is reminded twice.
// Optional ?today=YYYY-MM-DD is the client's local date (default: the server's date).
app.get('/api/notifications', authenticateToken, [
  query('today').optional().custom((v) => !!parseDateOnly(v)).withMessage('Invalid date.'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }
  const userId = req.user.id;

  try {
    const user = await User.findById(userId).select('_id');
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    await ensurePersonalBudget(userId);
    const recurringPayments = await RecurringPayment.find({ userId });
    const today = req.query.today || todayString();

    // Payments the user already confirmed are skipped when looking for the next payment.
    const paid = await PaymentOccurrence.find({
      userId,
      status: 'paid',
      recurringPaymentId: { $in: recurringPayments.map((p) => p._id) },
      dueDate: { $gte: today },
    }).select('recurringPaymentId dueDate');
    const paidKeys = new Set(paid.map((o) => `${o.recurringPaymentId}:${o.dueDate}`));

    const nextUnpaid = (payment) => {
      let from = today;
      for (let i = 0; i < 400; i += 1) { // a daily bill can have many consecutive paid days
        const due = nextOccurrence(payment, from);
        if (!due) return null;
        if (!paidKeys.has(`${payment._id}:${due}`)) return due;
        const d = parseDateOnly(due);
        from = formatDateOnly({ y: d.y, m: d.m, d: d.d + 1 });
      }
      return null;
    };
    const view = (payment, dueDate) => ({
      id: String(payment._id),
      name: payment.name,
      amount: payment.amount,
      frequency: normalizeFrequency(payment.frequency),
      nextDue: dueDate,
      daysUntilDue: daysUntil(today, dueDate),
    });

    const subscriptions = [];
    const upcomingBills = [];
    recurringPayments.forEach((payment) => {
      const dueDate = nextUnpaid(payment);
      if (!dueDate) return;
      if (String(payment.category).toLowerCase() === 'subscription') {
        subscriptions.push(view(payment, dueDate));
      } else {
        const item = view(payment, dueDate);
        if (item.daysUntilDue >= 1 && item.daysUntilDue <= 5) upcomingBills.push(item);
      }
    });
    const byDate = (a, b) => a.nextDue.localeCompare(b.nextDue) || a.name.localeCompare(b.name);

    res.status(200).json({
      subscriptions: subscriptions.sort(byDate),
      upcomingBills: upcomingBills.sort(byDate),
    });
  } catch (error) {
    console.error('Error fetching notifications:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST route for logout
app.post('/api/logout', (req, res) => {
  const token = req.header('Authorization')?.split(' ')[1];
  if (!token) {
    return res.status(400).json({ message: 'No token provided' });
  }
  tokenBlacklist.push(token);
  res.status(200).json({ message: 'Successfully logged out' });
});

/* ======================= Categories Routes ======================= */
// Categories of one budget space: ?budgetSpaceId=... (default: the Personal Budget). Never shared between spaces.
app.get('/api/categories', authenticateToken, [
  query('budgetSpaceId').optional().isMongoId().withMessage('Invalid budget ID'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }
  try {
    const space = await getOwnedSpace(req.user.id, req.query.budgetSpaceId);
    res.status(200).json((space.categories || []).map((c) => ({ _id: c._id, name: c.name })));
  } catch (error) {
    if (sendSpaceError(res, error)) return;
    console.error('Error fetching categories:', error.message);
    res.status(500).json({ error: 'Internal server error.' });
  }
});

app.post('/api/categories', authenticateToken, [
  body('name').notEmpty().withMessage('Category name is required'),
  body('budgetSpaceId').optional().isMongoId().withMessage('Invalid budget ID'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { name, budgetSpaceId } = req.body;

  try {
    const space = await getOwnedSpace(req.user.id, budgetSpaceId, { write: true });
    if (space.categories.some(category => category.name === name)) {
      return res.status(400).json({ error: 'Category already exists.' });
    }

    space.categories.push({ name });
    await space.save();
    res.status(201).json({ name, message: 'Category added successfully.' });
  } catch (error) {
    if (sendSpaceError(res, error)) return;
    console.error('Error adding category:', error.message);
    res.status(500).json({ error: 'Internal server error.' });
  }
});


/* ======================= Serve Frontend (React App) ======================= */
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, '../front-end/build')));
  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '../front-end/build/index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res.send('API is running... Front-end development server handles UI.');
  });
}
 
export default app;