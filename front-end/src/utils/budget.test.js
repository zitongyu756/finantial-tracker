import { summarizeMonth, percentSpent, toNumber, formatMoney, occurrenceState, paymentReminders } from './budget';

const NOW = new Date(2026, 11, 10); // 10 Dec 2026, local time
const tx = (amount, date, extra = {}) => ({ amount, date, category: 'Food', merchant: 'x', ...extra });

describe('percentSpent', () => {
  it('computes a whole-number percentage', () => expect(percentSpent(850, 1500)).toBe(57));
  it('can exceed 100% when overspending', () => expect(percentSpent(1800, 1500)).toBe(120));
  it.each([[0], [undefined], [null], [NaN], ['abc'], [-5], [Infinity]])(
    'returns null (never NaN/Infinity) for budget %p', (budget) => expect(percentSpent(100, budget)).toBeNull()
  );
  it('treats invalid spending as 0', () => expect(percentSpent(undefined, 100)).toBe(0));
});

describe('toNumber / formatMoney', () => {
  it('coerces invalid values to 0', () => {
    expect([undefined, null, '', 'abc', NaN, Infinity].map(toNumber)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(toNumber('12.5')).toBe(12.5);
  });
  it('formats currency', () => expect(formatMoney(1500)).toBe('$1,500.00'));
});

const TODAY = '2026-12-10';
const occ = (name, dueDate, amount, extra = {}) => ({
  recurringPaymentId: name, name, category: 'Bill', amount, dueDate, status: 'unpaid', frequency: 'monthly', ...extra,
});
const paidOcc = (name, dueDate, amount, extra = {}) => occ(name, dueDate, amount, { status: 'paid', ...extra });
const paidTx = (name, date, amount) => tx(amount, `${date}T12:00:00Z`, { recurringPaymentId: name });

describe('occurrenceState / paymentReminders', () => {
  it('labels by due date and confirmation, never "paid" just because the date passed', () => {
    expect(occurrenceState(occ('a', '2026-12-11', 1), TODAY)).toBe('scheduled');
    expect(occurrenceState(occ('a', '2026-12-10', 1), TODAY)).toBe('dueToday');
    expect(occurrenceState(occ('a', '2026-12-01', 1), TODAY)).toBe('overdue');
    expect(occurrenceState(paidOcc('a', '2026-12-01', 1), TODAY)).toBe('paid');
  });

  it('reminds from the due date on, until paid or dismissed for today', () => {
    const list = [
      occ('future', '2026-12-11', 1),
      occ('today', '2026-12-10', 1),
      occ('overdue', '2026-12-02', 1),
      paidOcc('paid', '2026-12-03', 1),
      occ('hidden', '2026-12-04', 1, { dismissedOn: TODAY }),
      occ('hiddenYesterday', '2026-12-04', 1, { dismissedOn: '2026-12-09' }),
      occ('gone', '2026-12-04', 1, { canceled: true }),
    ];
    expect(paymentReminders(list, TODAY).map((o) => o.name)).toEqual(['overdue', 'hiddenYesterday', 'today']);
  });

  it('shows no reminders for the previous month once a new month starts', () => {
    expect(paymentReminders([occ('rent', '2026-12-28', 1)], '2027-01-01')).toEqual([]);
  });
});

describe('summarizeMonth', () => {
  it('matches the worked example: 1500 budget, 850 spent, 2100 fixed => 3600 planned', () => {
    const scheduled = [occ('rent', '2026-12-01', 1800), occ('ins', '2026-12-05', 200), occ('net', '2026-12-20', 100)];
    const discretionary = [tx(500, '2026-12-03T12:00:00Z'), tx(350, '2026-12-08T12:00:00Z')];

    const unpaid = summarizeMonth({ transactions: discretionary, occurrences: scheduled, monthlyLimit: 1500, now: NOW, today: TODAY });
    expect(unpaid.discretionarySpent).toBe(850);
    expect(unpaid.fixedTotal).toBe(2100);
    expect(unpaid.plannedTotal).toBe(3600);
    expect(unpaid.totalSpent).toBe(850); // overdue / scheduled bills are not spending until confirmed
    expect(unpaid.remaining).toBe(650);
    expect(unpaid.percentSpent).toBe(57);
    expect(unpaid.fixedBills.map((b) => b.status)).toEqual(['overdue', 'overdue', 'scheduled']);

    const confirmed = [paidOcc('rent', '2026-12-01', 1800), paidOcc('ins', '2026-12-05', 200), paidOcc('net', '2026-12-20', 100)];
    const txs = [paidTx('rent', '2026-12-01', 1800), paidTx('ins', '2026-12-05', 200), paidTx('net', '2026-12-20', 100)];
    const paid = summarizeMonth({ transactions: [...discretionary, ...txs], occurrences: confirmed, monthlyLimit: 1500, now: NOW, today: TODAY });
    expect(paid.totalSpent).toBe(2950);
    expect(paid.discretionarySpent).toBe(850); // fixed bills do not consume the discretionary budget
    expect(paid.remaining).toBe(650);
    expect(paid.fixedTotal).toBe(2100); // and are not double counted in the plan
    expect(paid.plannedTotal).toBe(3600);
    expect(paid.fixedBills.every((b) => b.status === 'paid')).toBe(true);
  });

  it('an overdue unpaid payment is excluded from Total Spending', () => {
    const s = summarizeMonth({ occurrences: [occ('rent', '2026-12-01', 1800)], monthlyLimit: 100, now: NOW, today: TODAY });
    expect(s.totalSpent).toBe(0);
    expect(s.fixedBills[0].status).toBe('overdue');
    expect(s.plannedTotal).toBe(1900);
  });

  it('supports overspending beyond 100%', () => {
    const s = summarizeMonth({ transactions: [tx(1800, '2026-12-02T12:00:00Z')], monthlyLimit: 1500, now: NOW });
    expect(s.percentSpent).toBe(120);
    expect(s.remaining).toBe(-300);
  });

  it.each([[0], [undefined], [null], [NaN], ['abc'], [-100]])('shows the empty state for budget %p', (limit) => {
    const s = summarizeMonth({ transactions: [tx(50, '2026-12-02T12:00:00Z')], monthlyLimit: limit, now: NOW });
    expect(s.hasBudget).toBe(false);
    expect(s.percentSpent).toBeNull();
    expect(s.remaining).toBeNull();
    expect(s.totalSpent).toBe(50);
  });

  it('handles no transactions and no fixed expenses', () => {
    const s = summarizeMonth({ monthlyLimit: 500, now: NOW });
    expect(s).toMatchObject({ totalSpent: 0, percentSpent: 0, remaining: 500, fixedTotal: 0, plannedTotal: 500 });
    expect(s.fixedBills).toEqual([]);
  });

  it('only counts the current local calendar month, including legacy midnight-UTC dates', () => {
    const s = summarizeMonth({
      transactions: [
        tx(1, '2026-12-01T00:00:00Z'), tx(2, '2026-12-31T12:00:00Z'), tx(100, '2026-11-30T12:00:00Z'),
        tx(100, '2027-01-01T00:00:00Z'), tx(100, '2025-12-15T12:00:00Z'), tx(100, 'not a date'),
      ],
      monthlyLimit: 10, now: NOW,
    });
    expect(s.discretionarySpent).toBe(3);
  });

  it('avoids floating-point drift', () => {
    const s = summarizeMonth({ transactions: [tx(0.1, '2026-12-02T12:00:00Z'), tx(0.2, '2026-12-03T12:00:00Z')], monthlyLimit: 1, now: NOW });
    expect(s.discretionarySpent).toBe(0.3);
  });

  it('sorts fixed bills by first due date and tolerates bad amounts', () => {
    const s = summarizeMonth({
      occurrences: [occ('Late', '2026-12-28', '15'), occ('Early', '2026-12-02', 5), occ('Odd', '2026-12-30', undefined)],
      now: NOW, today: TODAY,
    });
    expect(s.fixedBills.map((b) => b.name)).toEqual(['Early', 'Late', 'Odd']);
    expect(s.fixedTotal).toBe(20);
  });

  describe('payment frequencies: each occurrence is independent', () => {
    const weekly = ['2026-12-02', '2026-12-09', '2026-12-16', '2026-12-23', '2026-12-30'];
    const base = [occ('rent', '2026-12-01', 1800), ...weekly.map((d) => occ('clean', d, 50, { frequency: 'weekly' }))];

    it('counts every scheduled payment in the month', () => {
      const s = summarizeMonth({ occurrences: base, monthlyLimit: 1500, now: NOW, today: TODAY });
      expect(s.fixedTotal).toBe(2050);
      expect(s.plannedTotal).toBe(3550);
      expect(s.fixedBills.map((b) => [b.name, b.count, b.scheduledTotal])).toEqual([['rent', 1, 1800], ['clean', 5, 250]]);
    });

    it('shows "2 of 5 paid" and spends only the confirmed ones', () => {
      const occs = base.map((o) => (['2026-12-02', '2026-12-09'].includes(o.dueDate) && o.name === 'clean' ? { ...o, status: 'paid' } : o));
      const txs = [paidTx('clean', '2026-12-02', 50), paidTx('clean', '2026-12-09', 50), tx(100, '2026-12-05T12:00:00Z')];
      const s = summarizeMonth({ transactions: txs, occurrences: occs, monthlyLimit: 1500, now: NOW, today: TODAY });
      const cleaning = s.fixedBills.find((b) => b.name === 'clean');
      expect(cleaning).toMatchObject({ count: 5, paidCount: 2, status: 'partial', worst: 'scheduled' });
      expect(cleaning.payments.map((p) => p.state)).toEqual(['paid', 'paid', 'scheduled', 'scheduled', 'scheduled']);
      expect(s.totalSpent).toBe(200);
      expect(s.discretionarySpent).toBe(100);
      expect(s.fixedTotal).toBe(2050);
    });

    it('is "paid" only when every payment is confirmed', () => {
      const all = weekly.map((d) => paidOcc('clean', d, 50, { frequency: 'weekly' }));
      expect(summarizeMonth({ occurrences: all, now: NOW, today: TODAY }).fixedBills[0].status).toBe('paid');
      expect(summarizeMonth({ occurrences: [...all.slice(1), occ('clean', weekly[0], 50)], now: NOW, today: TODAY }).fixedBills[0].status).toBe('partial');
    });

    it('uses the most urgent unpaid state: due today beats scheduled, overdue beats due today', () => {
      const s = summarizeMonth({ occurrences: [occ('a', '2026-12-10', 1), occ('a', '2026-12-17', 1)], now: NOW, today: TODAY });
      expect(s.fixedBills[0].status).toBe('dueToday');
      const t = summarizeMonth({ occurrences: [occ('a', '2026-12-03', 1), occ('a', '2026-12-10', 1)], now: NOW, today: TODAY });
      expect(t.fixedBills[0].status).toBe('overdue');
    });
  });

  it('keeps the paid history of a cancelled expense but nothing unpaid', () => {
    const s = summarizeMonth({
      transactions: [paidTx('old', '2026-12-02', 50)],
      occurrences: [paidOcc('old', '2026-12-02', 50, { canceled: true })], monthlyLimit: 0, now: NOW, today: TODAY,
    });
    expect(s.totalSpent).toBe(50);
    expect(s.fixedBills[0]).toMatchObject({ canceled: true, status: 'paid' });
  });
});

describe('budget spaces: monthly vs project scope', () => {
  const trip = [
    tx(450, '2026-10-20T12:00:00Z'), // flight bought before the trip
    tx(300, '2026-11-02T12:00:00Z'),
    tx(120, '2026-12-03T12:00:00Z'),
    tx(80, '2027-01-08T12:00:00Z'), // after the current month
  ];

  it('a Monthly Budget only counts the current calendar month and its limit stays across months', () => {
    const dec = summarizeMonth({ transactions: trip, monthlyLimit: 500, now: new Date(2026, 11, 10) });
    expect(dec.discretionarySpent).toBe(120);
    expect(dec.remaining).toBe(380);
    const nov = summarizeMonth({ transactions: trip, monthlyLimit: 500, now: new Date(2026, 10, 30) });
    expect(nov.discretionarySpent).toBe(300); // Nov 30 -> Nov only
    const dec1 = summarizeMonth({ transactions: trip, monthlyLimit: 500, now: new Date(2026, 11, 1) });
    expect(dec1.discretionarySpent).toBe(120); // the limit is unchanged, spending starts over
    expect(dec1.budget).toBe(500);
  });

  it('a Project Budget accumulates across every month, including before its start date', () => {
    const total = summarizeMonth({ transactions: trip, monthlyLimit: 1000, now: new Date(2026, 11, 10), allTime: true });
    expect(total.discretionarySpent).toBe(950);
    expect(total.remaining).toBe(50);
    expect(total.percentSpent).toBe(95);
    // the same project viewed next month still has all of its spending
    const later = summarizeMonth({ transactions: trip, monthlyLimit: 1000, now: new Date(2027, 5, 1), allTime: true });
    expect(later.discretionarySpent).toBe(950);
  });

  it('a Project Budget can be overspent, and an empty one shows no NaN or Infinity', () => {
    expect(summarizeMonth({ transactions: trip, monthlyLimit: 500, allTime: true, now: new Date(2026, 11, 10) })).toMatchObject({ percentSpent: 190, remaining: -450 });
    const empty = summarizeMonth({ transactions: [], monthlyLimit: 0, allTime: true, now: new Date(2026, 11, 10) });
    expect(empty).toMatchObject({ hasBudget: false, percentSpent: null, remaining: null, discretionarySpent: 0, totalSpent: 0 });
    expect(JSON.stringify(empty)).not.toMatch(/NaN|Infinity/);
  });

  it('a custom budget summary has no fixed expenses', () => {
    const s = summarizeMonth({ transactions: trip, monthlyLimit: 500, now: new Date(2026, 11, 10) });
    expect(s.fixedBills).toEqual([]);
    expect(s.fixedTotal).toBe(0);
  });
});

describe('categoryBreakdown', () => {
  const { categoryBreakdown } = require('./budget');
  const t = (category, amount) => ({ category, amount });

  it('sorts by spending, gives shares of the total, and flags categories over their budget', () => {
    const b = categoryBreakdown([t('Food', 150), t('Bill', 50), t('Food', 50), t('Fun', 250)], { Food: 150, Bill: 100 });
    expect(b.total).toBe(500);
    expect(b.rows.map((r) => [r.name, r.spent, r.percent, r.limit, r.over])).toEqual([
      ['Fun', 250, 50, null, false], ['Food', 200, 40, 150, true], ['Bill', 50, 10, 100, false],
    ]);
    expect(b.top.name).toBe('Fun');
  });
  it('lists a budgeted category with no spending at $0 and exactly-at-budget is not over', () => {
    const b = categoryBreakdown([t('Food', 100)], { Food: 100, Travel: 300 });
    expect(b.rows.map((r) => [r.name, r.percent, r.over])).toEqual([['Food', 100, false], ['Travel', 0, false]]);
  });
  it('lists every configured category, custom ones too, including those with no spending', () => {
    const b = categoryBreakdown([t('Food', 10), t('dance', 25)], { Food: 100 }, ['Food', 'Transportation', 'Bill', 'Subscription', 'Entertainment', 'dance', 'daily']);
    expect(b.rows.map((r) => r.name)).toEqual(['dance', 'Food', 'Bill', 'daily', 'Entertainment', 'Subscription', 'Transportation']);
    expect(b.rows.find((r) => r.name === 'daily')).toMatchObject({ spent: 0, percent: 0 });
  });
  it('does not drop legacy transactions whose category is unmatched, blank, or differs by case/spacing', () => {
    const b = categoryBreakdown([t('food ', 10), t('FOOD', 5), t('Old Category', 40), t('', 3), t(undefined, 2)], {}, ['Food']);
    expect(b.rows.map((r) => [r.name, r.spent])).toEqual([['Old Category', 40], ['Food', 15], ['Uncategorized', 5]]);
    expect(b.total).toBe(60); // every amount is counted
  });
  it('its total always equals the dashboard discretionary spending', () => {
    const NOW = new Date(2026, 11, 10);
    const txs = [
      { category: 'Food', amount: 30, date: '2026-12-09T12:00:00Z' }, { category: 'dance', amount: 25, date: '2026-12-10T12:00:00Z' },
      { category: 'Gone', amount: 7.1, date: '2026-12-02T12:00:00Z' }, { category: 'Food', amount: 99, date: '2026-11-30T12:00:00Z' },
      { category: 'Bill', amount: 560, date: '2026-12-10T12:00:00Z', recurringPaymentId: 'x' },
    ];
    for (const allTime of [false, true]) {
      const s = summarizeMonth({ transactions: txs, monthlyLimit: 500, now: NOW, allTime });
      expect(categoryBreakdown(s.discretionaryTransactions, {}, ['Food']).total).toBe(s.discretionarySpent);
    }
  });
  it('handles no data and zero spending without NaN', () => {
    for (const input of [[], [t('Food', 0)], undefined]) {
      const b = categoryBreakdown(input, { Food: 50 });
      expect(b.top).toBeNull();
      expect(JSON.stringify(b)).not.toMatch(/NaN|Infinity/);
      expect(b.rows.every((r) => r.percent === 0)).toBe(true);
    }
  });
});

describe('budgetAlerts', () => {
  const { budgetAlerts } = require('./budget');
  it('lists categories over their limit (custom ones too) with spent, limit, overspend and percentage', () => {
    const a = budgetAlerts(
      [{ category: 'Food', amount: 150 }, { category: 'dance', amount: 90 }, { category: 'Bill', amount: 50 }, { category: 'Fun', amount: 100 }],
      { Food: 100, dance: 60, Bill: 50, Fun: 200 }
    );
    expect(a).toEqual([
      { name: 'Food', spent: 150, limit: 100, overBy: 50, percentSpent: 150 },
      { name: 'dance', spent: 90, limit: 60, overBy: 30, percentSpent: 150 },
    ]); // exactly at the limit, or no limit, is not an alert
  });
  it('is empty with no data, no limits or zero spending', () => {
    expect(budgetAlerts([], { Food: 10 })).toEqual([]);
    expect(budgetAlerts([{ category: 'Food', amount: 5 }], {})).toEqual([]);
  });
});

describe('viewing an earlier month', () => {
  const occ = (name, dueDate, status = 'unpaid') => ({ recurringPaymentId: name, name, dueDate, amount: 40, status });
  it('counts only that month: its transactions, its (saved) budget and its fixed payments, with real statuses', () => {
    const NOV = new Date(2026, 10, 1);
    const s = summarizeMonth({
      transactions: [
        { amount: 350, date: '2026-11-12T12:00:00Z', category: 'Food' },
        { amount: 40, date: '2026-11-05T12:00:00Z', category: 'Bill', recurringPaymentId: 'gym' },
        { amount: 999, date: '2026-12-02T12:00:00Z', category: 'Food' },
      ],
      occurrences: [occ('gym', '2026-11-05', 'paid'), occ('phone', '2026-11-10')],
      monthlyLimit: 1500, now: NOV, today: '2026-12-10',
    });
    expect(s.discretionarySpent).toBe(350);
    expect(s.totalSpent).toBe(390); // + the confirmed fixed payment only
    expect(s.plannedTotal).toBe(1500 + 80);
    expect(s.fixedBills.map((b) => [b.name, b.status])).toEqual([['gym', 'paid'], ['phone', 'overdue']]); // unpaid past payments are overdue, never "paid"
    expect(s.year).toBe(2026); expect(s.month).toBe(10);
  });
});
