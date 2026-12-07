import { maximumAmountWon } from './contracts';

const wonDigitLimit = String(maximumAmountWon).length;

/** The digits of an amount typed in won, without separators, leading zeros or other characters. */
export function wonDigits(typed: string): string {
  return typed.replace(/\D/g, '').replace(/^0+/, '').slice(0, wonDigitLimit);
}

/** An amount typed in won with thousands separators, as the amount field shows it. */
export function groupedWon(typed: string): string {
  const digits = wonDigits(typed);
  return digits === '' ? '' : Number(digits).toLocaleString('ko-KR');
}
