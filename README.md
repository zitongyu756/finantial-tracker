# Financial Tracker

A personal-finance web app for tracking spending against a budget, planning recurring bills, and keeping time-bound projects (trips, events) separate from everyday spending.

Built with React, Express and MongoDB.

## Features

- **Accounts and auth:** register and log in with JWT-based sessions and bcrypt-hashed passwords.
- **Transactions:** add, edit and delete expenses by merchant, category, amount and date. The UI updates immediately, and dates are handled as local calendar dates.
- **Monthly Spending Overview:** planned, discretionary, fixed and total spending for the month, with a budget progress bar and a sortable category breakdown (spend, share of total, budget, over-budget highlighting).
- **Budgets and categories:** a monthly budget plus optional per-category limits, and custom categories.
- **Fixed expenses:** recurring bills with daily, weekly, biweekly, monthly, quarterly, semiannual and annual schedules. Each payment is confirmed as Paid or Not Paid, can be undone, and never creates a duplicate transaction. Bills can be cancelled while keeping their paid history.
- **Notifications:** payment reminders (Paid / Not Paid / Cancel Payment), upcoming bills due in the next 5 days, a subscriptions list, and budget alerts for categories over their limit.
- **Budget spaces:** a default Personal Budget plus dated Project Budgets (trips, events) with isolated transactions, limits and categories. Spaces can be renamed, archived (read-only), restored and deleted.
- **Historical spending:** browse any past month of the Personal Budget. Each month keeps the budget limits and fixed-expense amounts and statuses it had at the time, and past expenses and payments can still be added, edited, paid or undone. Future months are not selectable.

## Tech stack

| Layer    | Technology |
|----------|------------|
| Front end | React 18 (Create React App), React Router 6, Axios, Chart.js |
| Back end  | Node.js (ES modules), Express 4, Mongoose 8, express-validator, node-cron |
| Database  | MongoDB |
| Auth      | JSON Web Tokens, bcrypt |
| Testing   | Mocha, Chai and Supertest (back end); Jest (front end) |

## Architecture

```
front-end/                React single-page app (port 3000)
  src/pages/              Home dashboard, Transactions, Fixed Expenses, account pages
  src/components/         Overview, notifications, modals, month selector
  src/context/            Active budget space and selected month (in memory)
  src/utils/              Budget math, API helpers, date helpers (unit tested)
back-end/                 Express REST API (port 3001)
  app.js                  Core routes: transactions, budget limits, categories, bills, notifications
  budgetSpaceRoutes.js    Budget space CRUD, archive and restore
  fixedPaymentRoutes.js   Payment occurrences: pay, not paid, undo
  models/                 User, BudgetSpace, RecurringPayment, PaymentOccurrence
  utils/schedule.js       Single source of truth for recurring due dates
  utils/paymentOccurrences.js  Idempotent payment confirmation and history snapshots
  cron-jobs/              Daily job that records due payments as unpaid
  scripts/                Idempotent data migration for budget spaces
ux-design/                Original wireframes and app map
```

Key design points:

- **Schedule module:** every due date comes from `utils/schedule.js` (anchored to the start date, month-end clamped, no drift), so the dashboard, notifications and Fixed Expenses page agree.
- **Payment occurrences:** a payment is identified by (expense, due date) and uses its own id as its transaction id. Confirming twice or in parallel therefore creates exactly one transaction, and undo removes exactly that one.
- **History:** budget limits are versioned by month, and an expense's earlier months are saved before it is edited or deleted. An expense never appears in a month before the one it was created in.
- **Ownership:** every route uses the authenticated user's id and never one from the request body, and another user's data returns 404.

## Getting started

Prerequisites: Node.js 18+ and a MongoDB instance (a local `mongod` is simplest).

```bash
git clone https://github.com/zitongyu756/finantial-tracker.git
cd finantial-tracker

# 1. Back end
cd back-end
cp .env.example .env        # then edit the values (see below)
npm install
npm start                   # http://localhost:3001

# 2. Front end (second terminal)
cd front-end
cp .env.example .env
npm install
npm start                   # http://localhost:3000
```

Register an account on the login page and start adding expenses.

If you have data from before budget spaces existed, run the migration once. It is safe to repeat, and it prints before and after counts. Back up your database first.

```bash
cd back-end && node scripts/migrate-budget-spaces.js
```

### Environment variables

| File | Variable | Purpose |
|------|----------|---------|
| `back-end/.env` | `MONGODB_URI` | MongoDB connection string, e.g. `mongodb://127.0.0.1:27017/financial-tracker-dev` |
| `back-end/.env` | `JWT_SECRET` | Secret for signing tokens. Use a long random value, e.g. `openssl rand -hex 32` |
| `back-end/.env` | `PORT` | API port (default `3001`) |
| `front-end/.env` | `REACT_APP_SERVER_HOSTNAME` | API base URL (default `http://localhost:3001`) |

`.env` files are git-ignored. Only the `.env.example` templates are committed.

## Testing

Back-end tests need a **dedicated test database**; they refuse to run unless the database name contains `test`, and they drop it.

```bash
cd back-end
MONGODB_URI=mongodb://127.0.0.1:27017/financial-tracker-test npm test
```

This runs the schedule, category, payment-occurrence, budget-space, notification and historical-spending suites with coverage. A few older test files in `back-end/test/` (for example `user.test.js`) predate the current API and are not part of `npm test`.

```bash
cd front-end
CI=true npm test -- --watchAll=false
```

## Acknowledgements

This project started as a team project, and its original structure, wireframes and first features came from that collaboration:
[Marvell Prime](https://github.com/mp3355), [Tony Liu](https://github.com/tony102809), [Olivia Yu](https://github.com/zitongyu756), [Jessy Huang](https://github.com/jh7305) and [Chris Bobadilla](https://github.com/chrisbobadilla).
The budget spaces, fixed-expense payment workflow, notifications and historical spending described above were added afterwards.

## License

GNU General Public License v3.0. See [LICENSE.md](LICENSE.md).
