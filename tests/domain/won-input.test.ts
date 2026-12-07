import { describe, expect, it } from 'vitest';
import { maximumAmountWon } from '../../domain/contracts';
import { groupedWon, wonDigits } from '../../domain/won-input';

describe('typed won amounts', () => {
  it('groups the digits by thousands as the user types', () => {
    expect(groupedWon('4500')).toBe('4,500');
    expect(groupedWon('1,2345')).toBe('12,345');
    expect(groupedWon(String(maximumAmountWon))).toBe('1,000,000,000');
  });

  it('keeps only the digits for saving, exactly', () => {
    expect(wonDigits('12,345원')).toBe('12345');
    expect(Number(wonDigits('987,654,321'))).toBe(987_654_321);
    expect(wonDigits('007')).toBe('7');
  });

  it('leaves an empty or zero amount empty, so the required field still asks for one', () => {
    expect(groupedWon('')).toBe('');
    expect(groupedWon('0')).toBe('');
    expect(wonDigits('원')).toBe('');
  });

  it('stops at the largest amount a transaction may hold', () => {
    expect(wonDigits('12345678901')).toHaveLength(String(maximumAmountWon).length);
  });
});
