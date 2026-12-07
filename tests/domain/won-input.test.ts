import { describe, expect, it } from 'vitest';
import { readTypedWon, shownTypedWon } from '../../domain/won-input';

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
});
