import { expect } from 'chai';
import {
  occurrencesInMonth, nextOccurrence, occursOn, parseDateOnly, normalizeFrequency, daysUntil, describeBill,
} from '../utils/schedule.js';

const DEC = 11;
const bill = (frequency, startDate, extra = {}) => ({ frequency, startDate, ...extra });

describe('schedule: occurrencesInMonth', function () {
  it('daily: every day of the month (31 in December, 28 in Feb 2027)', function () {
    expect(occurrencesInMonth(bill('daily', '2026-01-01'), 2026, DEC)).to.have.length(31);
    expect(occurrencesInMonth(bill('daily', '2026-01-01'), 2027, 1)).to.have.length(28);
  });

  it('weekly: counts real weekdays - 5 in Dec 2026 for a Wednesday, 4 in Feb 2027', function () {
    expect(occurrencesInMonth(bill('weekly', '2026-12-02'), 2026, DEC)).to.deep.equal(['2026-12-02', '2026-12-09', '2026-12-16', '2026-12-23', '2026-12-30']);
    expect(occurrencesInMonth(bill('weekly', '2027-02-03'), 2027, 1)).to.have.length(4);
  });

  it('weekly: picks up the phase from a start date in an earlier month', function () {
    // Nov 30 is the anchor, so December is 7, 14, 21, 28
    expect(occurrencesInMonth(bill('weekly', '2026-11-30'), 2026, DEC)).to.deep.equal(['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
    // anchor a year and a half earlier, still the same weekday
    expect(occurrencesInMonth(bill('weekly', '2025-06-04'), 2026, DEC)).to.deep.equal(['2026-12-02', '2026-12-09', '2026-12-16', '2026-12-23', '2026-12-30']);
  });

  it('biweekly: every 14 days across month boundaries', function () {
    expect(occurrencesInMonth(bill('biweekly', '2026-11-25'), 2026, DEC)).to.deep.equal(['2026-12-09', '2026-12-23']);
    expect(occurrencesInMonth(bill('biweekly', '2026-11-25'), 2027, 0)).to.deep.equal(['2027-01-06', '2027-01-20']);
  });

  it('never produces dates before the start date', function () {
    expect(occurrencesInMonth(bill('weekly', '2026-12-20'), 2026, DEC)).to.deep.equal(['2026-12-20', '2026-12-27']);
    expect(occurrencesInMonth(bill('weekly', '2027-01-05'), 2026, DEC)).to.deep.equal([]);
    expect(occurrencesInMonth(bill('monthly', '2026-12-20'), 2026, 10)).to.deep.equal([]);
    expect(occurrencesInMonth(bill('monthly', '2027-01-01'), 2026, DEC)).to.deep.equal([]);
  });

  it('monthly: anchored to the original day, clamped (no drift after short months)', function () {
    const b = bill('monthly', '2026-01-31');
    expect(occurrencesInMonth(b, 2026, 1)).to.deep.equal(['2026-02-28']);
    expect(occurrencesInMonth(b, 2026, 2)).to.deep.equal(['2026-03-31']);
    expect(occurrencesInMonth(b, 2026, 3)).to.deep.equal(['2026-04-30']);
    expect(occurrencesInMonth(b, 2028, 1)).to.deep.equal(['2028-02-29']); // leap year
  });

  it('quarterly: every 3rd month from the start month', function () {
    const b = bill('quarterly', '2026-01-15');
    const months = [...Array(12).keys()].filter((m) => occurrencesInMonth(b, 2026, m).length);
    expect(months).to.deep.equal([0, 3, 6, 9]);
    expect(occurrencesInMonth(b, 2027, 0)).to.deep.equal(['2027-01-15']);
  });

  it('semiannually: every 6th month, clamped', function () {
    const b = bill('semiannually', '2026-03-31');
    expect(occurrencesInMonth(b, 2026, 2)).to.deep.equal(['2026-03-31']);
    expect(occurrencesInMonth(b, 2026, 8)).to.deep.equal(['2026-09-30']);
    expect(occurrencesInMonth(b, 2026, 5)).to.deep.equal([]);
  });

  it('annually: only in the anniversary month; Feb 29 falls on Feb 28 in common years', function () {
    const insurance = bill('annually', '2025-09-05');
    expect(occurrencesInMonth(insurance, 2026, 8)).to.deep.equal(['2026-09-05']);
    expect(occurrencesInMonth(insurance, 2026, DEC)).to.deep.equal([]);
    const leap = bill('annually', '2024-02-29');
    expect(occurrencesInMonth(leap, 2025, 1)).to.deep.equal(['2025-02-28']);
    expect(occurrencesInMonth(leap, 2028, 1)).to.deep.equal(['2028-02-29']);
  });

  it('legacy bills (day of month only) behave as monthly with no start bound', function () {
    expect(occurrencesInMonth({ dueDate: 15 }, 2026, DEC)).to.deep.equal(['2026-12-15']);
    expect(occurrencesInMonth({ dueDate: 31 }, 2027, 1)).to.deep.equal(['2027-02-28']);
    expect(occurrencesInMonth({ dueDate: 0 }, 2026, DEC)).to.deep.equal([]);
  });

  it('falls back to monthly for an unknown frequency instead of producing garbage', function () {
    expect(normalizeFrequency('Monthly')).to.equal('monthly');
    expect(occurrencesInMonth(bill('fortnightly', '2026-12-05'), 2026, DEC)).to.deep.equal(['2026-12-05']);
  });
});

describe('schedule: nextOccurrence / occursOn / helpers', function () {
  it('is inclusive of the from date', function () {
    expect(nextOccurrence(bill('weekly', '2026-12-02'), '2026-12-09')).to.equal('2026-12-09');
    expect(nextOccurrence(bill('weekly', '2026-12-02'), '2026-12-10')).to.equal('2026-12-16');
  });
  it('returns the start date when it is still in the future', function () {
    expect(nextOccurrence(bill('weekly', '2027-03-01'), '2026-12-10')).to.equal('2027-03-01');
    expect(nextOccurrence(bill('annually', '2030-06-01'), '2026-12-10')).to.equal('2030-06-01');
  });
  it('looks up to a year ahead for annual bills and rolls over the year', function () {
    expect(nextOccurrence(bill('annually', '2025-09-05'), '2026-12-10')).to.equal('2027-09-05');
    expect(nextOccurrence({ dueDate: 15 }, '2026-12-16')).to.equal('2027-01-15');
    expect(nextOccurrence({ dueDate: 31 }, '2027-02-10')).to.equal('2027-02-28');
  });
  it('occursOn checks a single calendar date', function () {
    expect(occursOn(bill('weekly', '2026-12-02'), '2026-12-16')).to.equal(true);
    expect(occursOn(bill('weekly', '2026-12-02'), '2026-12-17')).to.equal(false);
  });
  it('parseDateOnly rejects impossible dates and bad input', function () {
    expect(parseDateOnly('2026-02-31')).to.equal(null);
    expect(parseDateOnly('12/01/2026')).to.equal(null);
    expect(parseDateOnly(undefined)).to.equal(null);
    expect(parseDateOnly('2026-12-01')).to.deep.equal({ y: 2026, m: 11, d: 1 });
    expect(parseDateOnly(new Date(Date.UTC(2026, 11, 1, 12)))).to.deep.equal({ y: 2026, m: 11, d: 1 });
  });
  it('daysUntil counts calendar days (no DST drift)', function () {
    expect(daysUntil('2026-03-07', '2026-03-09')).to.equal(2); // US DST starts Mar 8
    expect(daysUntil('2026-12-10', '2026-12-10')).to.equal(0);
  });
  it('describeBill adds the computed schedule to the stored fields', function () {
    const d = describeBill({ name: 'Cleaning', amount: 50, frequency: 'weekly', startDate: new Date(Date.UTC(2026, 11, 2, 12)) }, { year: 2026, month: DEC, today: '2026-12-10' });
    expect(d.startDate).to.equal('2026-12-02');
    expect(d.occurrences).to.have.length(5);
    expect(d.nextDue).to.equal('2026-12-16');
    expect(describeBill({ dueDate: 15 }, { today: '2026-12-10' })).to.include({ frequency: 'monthly', startDate: null, nextDue: '2026-12-15' });
  });
});

describe('legacy bills (no start date) only appear from their creation month', () => {
  it('hides months before the month the bill was created', async () => {
    const { default: mongoose } = await import('mongoose');
    const id = mongoose.Types.ObjectId.createFromTime(Date.UTC(2026, 11, 10) / 1000); // created 2026-12-10
    const bill = { _id: id, dueDate: 15 };
    expect(occurrencesInMonth(bill, 2026, 10)).to.deep.equal([]);
    expect(occurrencesInMonth(bill, 2026, 11)).to.deep.equal(['2026-12-15']);
    expect(occurrencesInMonth(bill, 2027, 0)).to.deep.equal(['2027-01-15']);
  });
});
