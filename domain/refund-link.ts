import type { Transaction } from './contracts';

/** What a refund typed by hand says about itself, as far as it has been filled in. */
export type RefundClue = {
  merchant: string;
  amountWon: number;
  date: string;
};

/** What is left of a purchase to refund after the refunds already linked to it. */
export function remainingAmountWon(purchase: Transaction, rows: readonly Transaction[]): number {
  const refundedWon = rows
    .filter(refund => refund.kind === 'refund' && refund.refundOf === purchase.id)
    .reduce((sum, refund) => sum + refund.amount, 0);
  return purchase.amount - refundedWon;
}

function merchantKey(merchant: string): string {
  return merchant.trim().toLowerCase();
}

function couldCancel(
  purchase: Transaction,
  { clue, rows }: { clue: RefundClue; rows: readonly Transaction[] },
): boolean {
  if (purchase.kind !== 'purchase') return false;
  if (merchantKey(purchase.merchant) !== merchantKey(clue.merchant)) return false;
  if (clue.date && purchase.date > clue.date) return false;

  const remainingWon = remainingAmountWon(purchase, rows);
  return Number.isInteger(clue.amountWon) && clue.amountWon > 0
    ? clue.amountWon <= remainingWon
    : remainingWon > 0;
}

/**
 * The instalment purchase a refund typed by hand plausibly cancels: the only purchase with the same
 * merchant, not after it, with enough left to refund. None when no purchase or more than one fits,
 * or when the one that fits is a one-month purchase.
 */
export function cancelledInstallmentPurchase(
  rows: readonly Transaction[],
  clue: RefundClue,
): Transaction | undefined {
  if (!merchantKey(clue.merchant)) return undefined;

  const candidates = rows.filter(row => couldCancel(row, { clue, rows }));
  const [only] = candidates;
  return candidates.length === 1 && only.installments > 1 ? only : undefined;
}
