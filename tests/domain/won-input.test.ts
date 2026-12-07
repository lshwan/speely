import { describe, expect, it } from 'vitest';
import { caretAfterDigits, digitCount, readTypedWon, shownTypedWon } from '../../domain/won-input';

describe('typed won amounts', () => {
  it('reads separators, a won sign and full-width digits as the exact integer', () => {
    expect(readTypedWon('1,234,567')).toEqual({ type: 'amount', amountWon: 1_234_567 });
    expect(readTypedWon('₩ 4,500원')).toEqual({ type: 'amount', amountWon: 4500 });
    expect(readTypedWon('４５００')).toEqual({ type: 'amount', amountWon: 4500 });
    expect(readTypedWon('1,000,000,000')).toEqual({ type: 'amount', amountWon: 1_000_000_000 });
  });

  it('drops only a fraction of zeros, never rescaling the amount', () => {
    expect(readTypedWon('4,500.00')).toEqual({ type: 'amount', amountWon: 4500 });
    expect(readTypedWon('4,500.')).toEqual({ type: 'amount', amountWon: 4500 });
    expect(readTypedWon('4,500.50')).toEqual({ type: 'invalid', problem: 'fraction' });
    expect(readTypedWon('4.500.00')).toEqual({ type: 'invalid', problem: 'not-a-number' });
  });

  it('refuses a sign, letters, zero and anything past the largest amount', () => {
    expect(readTypedWon('-5,000')).toEqual({ type: 'invalid', problem: 'negative' });
    expect(readTypedWon('－5000')).toEqual({ type: 'invalid', problem: 'negative' });
    expect(readTypedWon('5천')).toEqual({ type: 'invalid', problem: 'not-a-number' });
    expect(readTypedWon('0')).toEqual({ type: 'invalid', problem: 'zero' });
    expect(readTypedWon('1,000,000,001')).toEqual({ type: 'invalid', problem: 'over-limit' });
    expect(readTypedWon('99999999999999999999')).toEqual({
      type: 'invalid',
      problem: 'over-limit',
    });
    expect(readTypedWon(' ')).toEqual({ type: 'empty' });
  });

  it('shows a whole amount grouped and anything else as typed', () => {
    expect(shownTypedWon('1234567')).toBe('1,234,567');
    expect(shownTypedWon('４５００')).toBe('4,500');
    expect(shownTypedWon('4,500.00')).toBe('4,500.00');
    expect(shownTypedWon('-5,000')).toBe('-5,000');
    expect(shownTypedWon('1500000000')).toBe('1,500,000,000');
    expect(shownTypedWon('9'.repeat(25))).toBe('9'.repeat(25));
    expect(shownTypedWon('')).toBe('');
  });

  it('puts the caret back after the same digit once the amount is regrouped', () => {
    expect(digitCount('123,4')).toBe(4);
    expect(digitCount('１2')).toBe(2);
    expect(caretAfterDigits('1,234,567', 4)).toBe(5);
    expect(caretAfterDigits('1,234,567', 1)).toBe(1);
    expect(caretAfterDigits('1,234,567', 0)).toBe(0);
    expect(caretAfterDigits('1,234', 9)).toBe(5);
    expect(caretAfterDigits('４,５００.５', 2)).toBe(3);
  });
});
