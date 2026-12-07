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

/** A whole amount exactly as the field groups it; only these commas are the field's own. */
const fieldGrouping = /^\d{1,3}(?:,\d{3})*$/;

/** What an edit did, from the input event: typing, deleting either way, or replacing the text (a paste or fill). */
export type EditKind = 'insert' | 'backward' | 'forward' | 'replace';

/** The amount field after an edit: what to show, and how many digits sit before the caret. */
export type AmountEdit = { shown: string; caretDigits: number };

/**
 * Applies an edit to the shown amount. Typing one character or deleting inside a grouped amount
 * regroups it, since its commas are the field's own; any other text, or an edit that adds a comma,
 * is read strictly.
 * Deleting only one of those commas deletes the digit on the far side of it, as the text would not
 * change; any other deleted character is taken literally.
 */
export function editTypedWon({
  previous,
  typed,
  caret,
  kind,
}: {
  previous: string;
  typed: string;
  caret: number;
  kind: EditKind;
}): AmountEdit {
  const deletes = kind === 'backward' || kind === 'forward';
  const ownGrouping = fieldGrouping.test(previous);
  const onlyCommaDeleted =
    deletes &&
    ownGrouping &&
    typed.length === previous.length - 1 &&
    commaCount(typed) === commaCount(previous) - 1 &&
    digitsOf(typed) === digitsOf(previous);
  const digitIndex = onlyCommaDeleted ? digitBeside(typed, caret, kind) : -1;
  const edited = digitIndex < 0 ? typed : typed.slice(0, digitIndex) + typed.slice(digitIndex + 1);
  const editedCaret = digitIndex < 0 ? caret : Math.min(caret, digitIndex);

  const singleKeyEdit = deletes || (kind === 'insert' && typed.length === previous.length + 1);
  const ownCommas = singleKeyEdit && ownGrouping && commaCount(edited) <= commaCount(previous);
  return {
    shown: shownTypedWon(ownCommas ? edited.replace(/,/g, '') : edited),
    caretDigits: digitCount(edited.slice(0, editedCaret)),
  };
}

function digitsOf(text: string): string {
  return text.normalize('NFKC').replace(/\D/g, '');
}

function commaCount(text: string): number {
  return text.normalize('NFKC').split(',').length - 1;
}

/** The index of the nearest digit before (backward) or from (forward) the caret, or -1. */
function digitBeside(text: string, caret: number, kind: 'backward' | 'forward'): number {
  const isDigit = (index: number) => /\d/.test(text.charAt(index).normalize('NFKC'));
  if (kind === 'backward') {
    for (let i = caret - 1; i >= 0; i--) if (isDigit(i)) return i;
    return -1;
  }
  for (let i = caret; i < text.length; i++) if (isDigit(i)) return i;
  return -1;
}
