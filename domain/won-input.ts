import { maximumAmountWon } from './contracts';

/** What an amount typed in won reads as; a typed value is never rescaled or rounded to fit. */
export type TypedWon =
  | { type: 'empty' }
  | { type: 'amount'; amountWon: number }
  | { type: 'invalid'; problem: 'zero' | 'negative' | 'fraction' | 'not-a-number' | 'over-limit' };

const wonSeparators = /[,\s원₩]/g;

/** Reads an amount typed in won: separators and full-width digits are fine, a sign or a non-zero fraction is not. */
export function readTypedWon(typed: string): TypedWon {
  const normalized = typed.normalize('NFKC').replace(wonSeparators, '');
  if (normalized === '') return { type: 'empty' };
  if (normalized.includes('-')) return { type: 'invalid', problem: 'negative' };

  const [whole = '', fraction, ...rest] = normalized.split('.');
  if (
    rest.length > 0 ||
    !/^\d*$/.test(whole) ||
    (fraction !== undefined && !/^\d*$/.test(fraction))
  )
    return { type: 'invalid', problem: 'not-a-number' };
  if (fraction !== undefined && /[1-9]/.test(fraction))
    return { type: 'invalid', problem: 'fraction' };

  const digits = whole.replace(/^0+/, '');
  if (digits === '') return { type: 'invalid', problem: 'zero' };
  if (digits.length > String(maximumAmountWon).length || Number(digits) > maximumAmountWon)
    return { type: 'invalid', problem: 'over-limit' };
  return { type: 'amount', amountWon: Number(digits) };
}

/** How the amount field shows what was typed: grouped by thousands when it reads as whole won, as typed otherwise. */
export function shownTypedWon(typed: string): string {
  const read = readTypedWon(typed);
  switch (read.type) {
    case 'empty':
      return '';
    case 'amount':
      return typed.includes('.') ? typed : read.amountWon.toLocaleString('ko-KR');
    case 'invalid':
      return read.problem === 'over-limit' && !typed.includes('.') ? groupedDigits(typed) : typed;
    default: {
      const unhandled: never = read;
      return unhandled;
    }
  }
}

const groupedDigitLimit = String(maximumAmountWon).length + 1;

/** A whole number just past the largest amount, grouped by thousands; anything longer stays as typed. */
function groupedDigits(typed: string): string {
  const digits = typed.normalize('NFKC').replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length > groupedDigitLimit) return typed;
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** The number of digits in `text`, full-width ones included. */
export function digitCount(text: string): number {
  return text.normalize('NFKC').replace(/\D/g, '').length;
}

/** The caret position in `shown` that sits just after its first `digits` digits. */
export function caretAfterDigits(shown: string, digits: number): number {
  if (digits <= 0) return 0;

  let seen = 0;
  for (let i = 0; i < shown.length; i++) {
    if (/\d/.test(shown.charAt(i).normalize('NFKC'))) seen++;
    if (seen === digits) return i + 1;
  }
  return shown.length;
}
