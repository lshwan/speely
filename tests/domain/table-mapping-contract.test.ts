import { it, expect } from 'vitest';
import { validateTableMapping } from '../../domain/extraction/table-mapping';

it('does not accept a partial billing mapping as a transaction table', () => {
  expect(
    validateTableMapping({ merchantColumn: 0, amountColumn: 1, dateColumn: 2 }, [
      '청구금액',
      '납부일',
    ]),
  ).toBeNull();
});

it('rejects invented, duplicate and blank source positions', () => {
  for (const mapping of [
    { merchantColumn: 1, amountColumn: 2, dateColumn: 2112010101010101 },
    { merchantColumn: 1, amountColumn: 1, dateColumn: 0 },
    { merchantColumn: 1, amountColumn: 2, dateColumn: 4 },
    { merchantColumn: 1, amountColumn: 3, dateColumn: 0 },
  ])
    expect(() => validateTableMapping(mapping, ['가맹점', '금액', null])).toThrow();
});

it('keeps a missing date unknown rather than assigning another column', () => {
  expect(
    validateTableMapping({ merchantColumn: 2, amountColumn: 1, dateColumn: 0 }, ['금액', '가맹점']),
  ).toEqual({ merchantColumn: 2, amountColumn: 1, dateColumn: 0 });
});

it('requires disambiguation when selected column titles repeat', () => {
  expect(() =>
    validateTableMapping({ merchantColumn: 1, amountColumn: 2, dateColumn: 4 }, [
      '가맹점명',
      '이용금액',
      ' 이용금액 ',
      '거래일자',
    ]),
  ).toThrow('ambiguous');
});
