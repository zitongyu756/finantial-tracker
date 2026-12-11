import mongoose from 'mongoose';
import { FREQUENCIES } from '../utils/schedule.js';
 
const RecurringPaymentSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // Fixed expenses always belong to the user's default (Personal) budget space.
  budgetSpaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'BudgetSpace' },
  accountId: { type: mongoose.Schema.Types.ObjectId }, // Optional: refers to the _id of an embedded account
  name: { type: String, required: true },
  category: { type: String, required: true },
  amount: { type: Number, required: true },
  // How often the bill recurs. Bills created before frequencies existed have none and are monthly.
  frequency: { type: String, enum: FREQUENCIES, default: 'monthly' },
  // First due date (a calendar date stored at noon UTC). Optional for legacy monthly bills.
  startDate: { type: Date },
  // Day of the month of the first due date (kept for backward compatibility; legacy bills only have this).
  dueDate: { type: Number, required: true },
  // When the expense was created. It is the earliest month the expense can appear in (see schedule.js).
  createdAt: { type: Date, default: Date.now },
  // Set when the expense is edited or removed: months before this date ('YYYY-MM-DD', a month start) have been
  // saved as payment records, and only those records describe them (the live schedule is not re-applied to the past).
  historyFrozenBefore: { type: String },
});
 
export default mongoose.model('RecurringPayment', RecurringPaymentSchema);
 