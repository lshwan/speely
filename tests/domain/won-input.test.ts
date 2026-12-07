import { describe, expect, it } from 'vitest';
import {
  caretAfterDigits,
  digitCount,
  editTypedWon,
  readTypedWon,
  shownTypedWon,
} from '../../domain/won-input';

const refused = (problem: string) => ({ type: 'invalid', problem });

describe('typed won amounts', () => {
  it('reads whole groups, a won sign and full-width digits as the exact integer', () => {
    expect(readTypedWon('1,234,567')).toEqual({ type: 'amount', amountWon: 1_234_567 });
    expect(readTypedWon('1234567')).toEqual({ type: 'amount', amountWon: 1_234_567 });
    expect(readTypedWon(' ₩ 4,500원 ')).toEqual({ type: 'amount', amountWon: 4500 });
    expect(readTypedWon('４５００')).toEqual({ type: 'amount', amountWon: 4500 });
    expect(readTypedWon('1,000,000,000')).toEqual({ type: 'amount', amountWon: 1_000_000_000 });
  });

  it('drops only a .0 or .00 after a well-formed amount', () => {
    expect(readTypedWon('4,500.00')).toEqual({ type: 'amount', amountWon: 4500 });
    expect(readTypedWon('4500.0')).toEqual({ type: 'amount', amountWon: 4500 });
    expect(readTypedWon('4,500.50')).toEqual(refused('fraction'));
    expect(readTypedWon('4,500.')).toEqual(refused('not-a-number'));
  });

  it('refuses any separator that could mean another scale', () => {
    expect(readTypedWon('5.000')).toEqual(refused('not-a-number'));
    expect(readTypedWon('4.000')).toEqual(refused('not-a-number'));
    expect(readTypedWon('4.500.00')).toEqual(refused('not-a-number'));
    expect(readTypedWon('4 500,00')).toEqual(refused('not-a-number'));
    expect(readTypedWon('4 500')).toEqual(refused('not-a-number'));
    expect(readTypedWon('12,34')).toEqual(refused('not-a-number'));
    expect(readTypedWon('1234,567')).toEqual(refused('not-a-number'));
    expect(readTypedWon('1e3')).toEqual(refused('not-a-number'));
  });

  it('refuses a sign, letters, zero and anything past the largest amount', () => {
    expect(readTypedWon('-5,000')).toEqual(refused('negative'));
    expect(readTypedWon('－5000')).toEqual(refused('negative'));
    expect(readTypedWon('5천')).toEqual(refused('not-a-number'));
    expect(readTypedWon('0')).toEqual(refused('zero'));
    expect(readTypedWon('1,000,000,001')).toEqual(refused('over-limit'));
    expect(readTypedWon('9'.repeat(20))).toEqual(refused('over-limit'));
    expect(readTypedWon(' ')).toEqual({ type: 'empty' });
  });

  it('shows a whole amount grouped and anything else as typed', () => {
    expect(shownTypedWon('1234567')).toBe('1,234,567');
    expect(shownTypedWon('４５００')).toBe('4,500');
    expect(shownTypedWon('4,500.00')).toBe('4,500.00');
    expect(shownTypedWon('5.000')).toBe('5.000');
    expect(shownTypedWon('-5,000')).toBe('-5,000');
    expect(shownTypedWon('1500000000')).toBe('1,500,000,000');
    expect(shownTypedWon('9'.repeat(25))).toBe('9'.repeat(25));
    expect(shownTypedWon('')).toBe('');
  });

  it('puts the caret back after the same digit once the amount is regrouped', () => {
    expect(digitCount('123,4')).toBe(4);
    expect(digitCount('１2')).toBe(2);
    expect(caretAfterDigits('1,234,567', 4)).toBe(5);
    expect(caretAfterDigits('1,234,567', 0)).toBe(0);
    expect(caretAfterDigits('1,234', 9)).toBe(5);
    expect(caretAfterDigits('４,５００.５', 2)).toBe(3);
  });
});

describe('editing the shown amount', () => {
  it('regroups a digit typed inside the grouped amount', () => {
    expect(
      editTypedWon({ previous: '123,456', typed: '1273,456', caret: 3, kind: 'insert' }),
    ).toEqual({ shown: '1,273,456', caretDigits: 3 });
  });

  it('reads a typed comma, a paste or a replacement strictly', () => {
    expect(editTypedWon({ previous: '12', typed: '12,', caret: 3, kind: 'insert' }).shown).toBe(
      '12,',
    );
    expect(
      editTypedWon({ previous: '1,234,567', typed: '12,34', caret: 5, kind: 'replace' }).shown,
    ).toBe('12,34');
    expect(
      editTypedWon({ previous: '1,234,567', typed: '12,34', caret: 5, kind: 'insert' }).shown,
    ).toBe('12,34');
  });

  it('deletes the digit before a comma that Backspace removed', () => {
    expect(
      editTypedWon({ previous: '123,456', typed: '123456', caret: 3, kind: 'backward' }),
    ).toEqual({ shown: '12,456', caretDigits: 2 });
  });

  it('deletes the digit after a comma that Delete removed', () => {
    expect(
      editTypedWon({ previous: '123,456', typed: '123456', caret: 3, kind: 'forward' }),
    ).toEqual({ shown: '12,356', caretDigits: 3 });
  });

  it('takes a deleted point, sign or won mark literally, never as a lost digit', () => {
    expect(
      editTypedWon({ previous: '1,234.00', typed: '1,23400', caret: 5, kind: 'backward' }),
    ).toEqual({ shown: '1,23400', caretDigits: 4 });
    expect(
      editTypedWon({ previous: '1,234.00', typed: '1,23400', caret: 5, kind: 'forward' }).shown,
    ).toBe('1,23400');
    expect(readTypedWon('1,23400')).toEqual(refused('not-a-number'));
    expect(
      editTypedWon({ previous: '-5,000', typed: '5,000', caret: 0, kind: 'forward' }).shown,
    ).toBe('5,000');
    expect(
      editTypedWon({ previous: '4,500.00원', typed: '4,500.00', caret: 8, kind: 'backward' }).shown,
    ).toBe('4,500.00');
  });

  it('regroups an ordinary deletion of a digit', () => {
    expect(
      editTypedWon({ previous: '1,234,567', typed: '1,23,567', caret: 4, kind: 'backward' }),
    ).toEqual({ shown: '123,567', caretDigits: 3 });
  });
});
