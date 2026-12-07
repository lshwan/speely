import { describe, expect, it } from 'vitest';
import {
  compareBySpendDate,
  shiftMonth,
  spendDays,
  spendDaysInMonth,
  spendMonthRange,
} from '../../domain/spend-days';

type Row = { id: string; date: string; time: string | null; createdAt: string };

function row(id: string, date: string, time: string | null): Row {
  return { id, date, time, createdAt: '2026-12-01T00:00:00Z' };
}

function recordedAt(base: Row, createdAt: string): Row {
  return { ...base, createdAt };
}

const ids = (rows: readonly Row[]) => rows.map(each => each.id);

describe('spend-date order', () => {
  it('puts the newest spend first: date, then time, then rows without a time', () => {
    const rows = [
      row('no-time', '2026-12-07', null),
      row('morning', '2026-12-07', '08:00'),
      row('earlier-day', '2026-12-06', '23:59'),
      row('evening', '2026-12-07', '21:00'),
    ];

    expect(ids(rows.toSorted(compareBySpendDate))).toEqual([
      'evening',
      'morning',
      'no-time',
      'earlier-day',
    ]);
  });

  it('breaks a tie by the newest record, then by id, whatever order the server sent', () => {
    const rows = [
      recordedAt(row('b', '2026-12-07', '12:00'), '2026-12-07T03:00:00Z'),
      recordedAt(row('newer', '2026-12-07', '12:00'), '2026-12-07T05:00:00Z'),
      recordedAt(row('a', '2026-12-07', '12:00'), '2026-12-07T03:00:00Z'),
    ];

    expect(ids(rows.toSorted(compareBySpendDate))).toEqual(['newer', 'a', 'b']);
    expect(ids(rows.toReversed().toSorted(compareBySpendDate))).toEqual(['newer', 'a', 'b']);
  });

  it('does not reorder the rows it was given', () => {
    const rows = [row('old', '2026-12-01', null), row('new', '2026-12-05', null)];
    spendDays(rows);
    expect(ids(rows)).toEqual(['old', 'new']);
  });
});

describe('spend days in a month', () => {
  const rows = [
    row('nov-30', '2026-11-30', '23:00'),
    row('dec-01', '2026-12-01', '00:10'),
    row('dec-07-a', '2026-12-07', '09:00'),
    row('dec-07-b', '2026-12-07', '19:00'),
    row('dec-31', '2026-12-31', null),
    row('jan-01', '2027-01-01', '00:00'),
  ];

  it('keeps only the month, from its first to its last day, grouped newest day first', () => {
    expect(
      spendDaysInMonth(rows, '2026-12').map(day => ({
        date: day.date,
        ids: ids(day.transactions),
      })),
    ).toEqual([
      { date: '2026-12-31', ids: ['dec-31'] },
      { date: '2026-12-07', ids: ['dec-07-b', 'dec-07-a'] },
      { date: '2026-12-01', ids: ['dec-01'] },
    ]);
  });

  it('steps across a year boundary', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
    expect(shiftMonth('2026-03', -1)).toBe('2026-02');
  });

  it('offers months from the earliest spend to this month, or a later spend', () => {
    expect(spendMonthRange(rows, '2026-12-07')).toEqual({ first: '2026-11', last: '2027-01' });
    expect(spendMonthRange([], '2026-12-07')).toEqual({ first: '2026-12', last: '2026-12' });
  });
});
