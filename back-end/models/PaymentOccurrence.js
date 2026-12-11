import mongoose from 'mongoose';

// One scheduled payment of a recurring expense: "bill X on due date D".
// Its identity is (recurringPaymentId, dueDate), enforced by a unique index. Rows are created
// lazily (when a payment comes due, or when the user acts on it), and kept for history.
// name / category / amount are snapshots, so history survives edits and cancellation of the bill.
const PaymentOccurrenceSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    budgetSpaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'BudgetSpace' }, // always the Personal Budget
    recurringPaymentId: { type: mongoose.Schema.Types.ObjectId, required: true },
    dueDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // calendar date, 'YYYY-MM-DD'
    name: { type: String, required: true },
    category: { type: String, required: true },
    amount: { type: Number, required: true },
    status: { type: String, enum: ['unpaid', 'paid'], default: 'unpaid' },
    paidAt: { type: Date }, // when the user confirmed payment
    dismissedOn: { type: String }, // local date ('YYYY-MM-DD') the user clicked "Not Paid"
    // The generated transaction. It always has the same _id as this occurrence.
    transactionId: { type: mongoose.Schema.Types.ObjectId },
  },
  { timestamps: true }
);

PaymentOccurrenceSchema.index({ recurringPaymentId: 1, dueDate: 1 }, { unique: true });

export default mongoose.model('PaymentOccurrence', PaymentOccurrenceSchema);
