import mongoose from 'mongoose';

// A budget space: one independent budget of a user (the default "Personal Budget", a custom
// monthly budget, or a one-off project budget). Spaces are rows in this ONE collection.
//
// What belongs to a space:
//  - its own categories and budget limits (stored here, never shared between spaces)
//  - its transactions: they stay in user.transactions, tagged with `budgetSpaceId`
// Fixed expenses (recurring payments, their occurrences and generated transactions) belong to
// the default space only.
const BudgetSpaceSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    type: { type: String, enum: ['monthly', 'project'], required: true, default: 'monthly' },
    isDefault: { type: Boolean, default: false }, // the Personal Budget; identified by this flag, never by its name
    status: { type: String, enum: ['active', 'archived'], default: 'active' },
    archivedAt: { type: Date },
    // Optional planning dates for project budgets: calendar dates 'YYYY-MM-DD'. They never filter spending.
    startDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    // Same shape as the legacy User.budgetLimits. For a project, monthlyLimit is the TOTAL project budget.
    budgetLimits: {
      monthlyLimit: { type: Number, default: 0, min: 0 },
      categories: [{ name: { type: String, required: true }, limit: { type: Number, default: 0, min: 0 } }],
    },
    // Versioned limits: { month: 'YYYY-MM', ... } = the limits in force from that month until the next entry.
    // Saving limits never rewrites an earlier month's entry, so past months keep the limits they had.
    limitHistory: [{
      month: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
      monthlyLimit: { type: Number, default: 0, min: 0 },
      categories: [{ name: { type: String, required: true }, limit: { type: Number, default: 0, min: 0 } }],
      _id: false,
    }],
    categories: {
      type: [{ name: { type: String, required: true } }],
      validate: {
        validator: (list) => new Set(list.map((c) => c.name)).size === list.length,
        message: 'Category names must be unique within a budget.',
      },
    },
    // Default space only: existing records (transactions, fixed expenses, payments) have been tagged.
    legacyAdopted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// Exactly one default space per user, enforced by the database.
BudgetSpaceSchema.index({ userId: 1, isDefault: 1 }, { unique: true, partialFilterExpression: { isDefault: true } });

export default mongoose.model('BudgetSpace', BudgetSpaceSchema);
