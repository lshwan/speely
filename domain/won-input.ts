import { maximumAmountWon } from './contracts';

/** What an amount typed in won reads as; a typed value is never rescaled or rounded to fit. */
export type TypedWon =
  | { type: 'empty' }
  | { type: 'amount'; amountWon: number }
  | { type: 'invalid'; problem: 'zero' | 'negative' | 'fraction' | 'not-a-number' | 'over-limit' };

// Commas only between whole three-digit groups; a fraction only as .0 or .00. Anything else is refused, never guessed.
const wholeWon = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/;
const zeroFraction = /^(?:0|00)$/;
const anyFraction = /^\d+$/;

/** Reads an amount typed in won; an ambiguous separator or fraction is refused, since a guess could change its scale. */
export function readTypedWon(typed: string): TypedWon {
  const core = typed
    .normalize('NFKC')
    .trim()
    .replace(/^₩\s*/, '')
    .replace(/\s*원$/, '');
  if (core === '') return { type: 'empty' };
  if (core.includes('-')) return { type: 'invalid', problem: 'negative' };

  const [whole = '', fraction, ...rest] = core.split('.');
  if (rest.length > 0 || !wholeWon.test(whole)) return { type: 'invalid', problem: 'not-a-number' };
  if (fraction !== undefined && !zeroFraction.test(fraction))
    return {
      type: 'invalid',
      problem: anyFraction.test(fraction) && /[1-9]/.test(fraction) ? 'fraction' : 'not-a-number',
    };

  const digits = whole.replace(/,/g, '').replace(/^0+/, '');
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
