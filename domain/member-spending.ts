import type { Transaction } from './contracts';
import { selectShares } from './ledger';

export type MemberSpending = { memberId: string; amountWon: number };

/** The month's spending split by who spent it; the parts always add up to `totalWon`. */
export type MonthSpendingByMember = {
  members: MemberSpending[];
  /** Spending with no spender set, or a spender who is no longer a member. */
  unassignedWon: number;
  totalWon: number;
};

const thisMonth = Object.freeze({
  period: 'this-month',
  ownerId: null,
  category: null,
  merchant: null,
} as const);

function addWon(sumWon: number, amountWon: number): number {
  const next = sumWon + amountWon;
  if (!Number.isSafeInteger(next)) throw new RangeError('금액 합계 범위를 초과했습니다.');
  return next;
}

/** Counts each row as the statistics do (refunds negative, instalments by month), by its spender. */
export function spendingByMember(
  rows: readonly Transaction[],
  memberIds: readonly string[],
  now: Date,
): MonthSpendingByMember {
  const wonByMember = new Map(memberIds.map(memberId => [memberId, 0]));
  let unassignedWon = 0;
  let totalWon = 0;

  for (const share of selectShares(rows, thisMonth, now)) {
    totalWon = addWon(totalWon, share.amountWon);
    const spenderId = share.transaction.consumerId;
    const memberWon = spenderId ? wonByMember.get(spenderId) : undefined;
    if (spenderId && memberWon !== undefined)
      wonByMember.set(spenderId, addWon(memberWon, share.amountWon));
    else unassignedWon = addWon(unassignedWon, share.amountWon);
  }

  return {
    members: [...wonByMember].map(([memberId, amountWon]) => ({ memberId, amountWon })),
    unassignedWon,
    totalWon,
  };
}
