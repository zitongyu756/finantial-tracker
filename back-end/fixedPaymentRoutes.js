import express from 'express';
import { body, query, validationResult } from 'express-validator';
import { authenticateToken } from './middleware/auth.js';
import { parseDateOnly, todayString } from './utils/schedule.js';
import {
  PaymentError, listMonth, confirmPayment, dismissForToday, undoPayment,
} from './utils/paymentOccurrences.js';

// Every route is scoped to the logged-in user (req.user.id from the JWT); user ids in the
// request body or query are never trusted.
const router = express.Router();
router.use(authenticateToken);

const validDate = (v) => !!parseDateOnly(v);
const identity = [
  body('recurringPaymentId').isMongoId().withMessage('Invalid expense id.'),
  body('dueDate').custom(validDate).withMessage('Invalid due date (YYYY-MM-DD).'),
  body('today').optional().custom(validDate).withMessage('Invalid date (YYYY-MM-DD).'),
];

const run = (action) => async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  try {
    res.status(200).json(await action(req));
  } catch (error) {
    if (error instanceof PaymentError) return res.status(error.status).json({ error: error.message });
    console.error('Payment occurrence error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// GET /api/payment-occurrences?year=2026&month=12&today=2026-12-10
router.get(
  '/',
  [
    query('year').isInt({ min: 1900, max: 2200 }).withMessage('Invalid year.'),
    query('month').isInt({ min: 1, max: 12 }).withMessage('Invalid month.'),
    query('today').optional().custom(validDate).withMessage('Invalid date (YYYY-MM-DD).'),
  ],
  run(async (req) => ({
    occurrences: await listMonth({
      userId: req.user.id,
      year: parseInt(req.query.year, 10),
      month: parseInt(req.query.month, 10) - 1,
      today: req.query.today || todayString(),
    }),
  }))
);

// "Paid": idempotent - repeating it never creates a second transaction.
router.post('/pay', identity, run((req) =>
  confirmPayment({ userId: req.user.id, ...pick(req), today: req.body.today || todayString() })));

// "Not Paid": hide the reminder for the rest of `today` (the client's local date).
router.post('/not-paid', identity, run((req) =>
  dismissForToday({ userId: req.user.id, ...pick(req), today: req.body.today || todayString() })));

// "Mark as unpaid": reverse a confirmation and remove its transaction.
router.post('/unpay', identity, run((req) =>
  undoPayment({ userId: req.user.id, ...pick(req), today: req.body.today })));

function pick(req) {
  return { recurringPaymentId: req.body.recurringPaymentId, dueDate: req.body.dueDate };
}

export default router;
