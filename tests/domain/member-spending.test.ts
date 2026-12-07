import { expect, it } from 'vitest';
import type { Transaction } from '../../domain/contracts';
import { spendingByMember } from '../../domain/member-spending';

const ownerId = '3c7d9e21-5b4a-4f6e-8d2c-1a0b9e8f7d61';
const partnerId = '7b1e4a90-2c3d-4f5e-9a8b-6c7d8e9f0a12';
const departedId = 'e4f5a6b7-8c9d-4e0f-a1b2-c3d4e5f6a7b8';
const now = new Date('2026-12-07T03:00:00Z');

function row(index: number, fields: Partial<Transaction>): Transaction {
  const id = `9a1f0c55-0d1e-4c43-9a51-${String(index).padStart(12, '0')}`;
  return {
    id,
    clientId: id,
    ownerId,
    groupId: '5e2a8b47-1c3d-4e9f-a6b5-7d8c0e1f2a31',
    merchant: '합성 가게',
    issuer: '시험카드',
    amount: 1_000,
    currency: 'KRW',
    date: '2026-12-03',
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '기타',
    classification: 'confirmed',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
    payerId: null,
    consumerId: null,
    revision: 1,
    createdAt: '2026-12-03T03:00:00Z',
    hidden: false,
    ...fields,
  };
}

it('splits this month by spender in exact won, refunds lowering their spender', () => {
  const spending = spendingByMember(
    [
      row(1, { amount: 12_345, consumerId: ownerId }),
      row(2, { amount: 1_000, kind: 'refund', consumerId: ownerId }),
      row(3, { amount: 6_789, consumerId: partnerId }),
      row(4, { amount: 2_500 }),
      row(5, { amount: 700, consumerId: departedId }),
      row(6, { amount: 900_000, consumerId: partnerId, date: '2026-11-30' }),
    ],
    [ownerId, partnerId],
    now,
  );

  expect(spending).toEqual({
    members: [
      { memberId: ownerId, amountWon: 11_345 },
      { memberId: partnerId, amountWon: 6_789 },
    ],
    unassignedWon: 3_200,
    totalWon: 21_334,
  });
});

it('counts only this month’s instalment of a purchase spread over months', () => {
  const spending = spendingByMember(
    [row(1, { amount: 100_000, installments: 3, date: '2026-11-10', consumerId: partnerId })],
    [ownerId, partnerId],
    now,
  );

  const partnerWon = spending.members.find(member => member.memberId === partnerId)?.amountWon;
  expect(partnerWon).toBe(spending.totalWon);
  expect(spending.totalWon).toBeGreaterThan(0);
  expect(spending.totalWon).toBeLessThan(100_000);
  expect(Number.isInteger(spending.totalWon)).toBe(true);
});

it('lists every member, with nothing spent as zero', () => {
  expect(spendingByMember([], [ownerId, partnerId], now)).toEqual({
    members: [
      { memberId: ownerId, amountWon: 0 },
      { memberId: partnerId, amountWon: 0 },
    ],
    unassignedWon: 0,
    totalWon: 0,
  });
});
