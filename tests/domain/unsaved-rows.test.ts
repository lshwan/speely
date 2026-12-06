import { expect, it } from 'vitest';
import type { Transaction } from '../../domain/contracts';
import { applySavedTransaction, keepUnsavedRows } from '../../domain/unsaved-rows';

function row(id: string, category: Transaction['category'], revision = 1): Transaction {
  return {
    id,
    ownerId: 'owner',
    groupId: 'group',
    revision,
    createdAt: '2026-10-21T00:00:00.000Z',
    hidden: false,
    clientId: crypto.randomUUID(),
    merchant: `가맹점 ${id}`,
    issuer: '삼성',
    amount: 1000,
    currency: 'KRW',
    date: '2026-10-21',
    time: null,
    kind: 'purchase',
    installments: 1,
    category,
    classification: 'suggested',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
  };
}

it('keeps unsaved local edits over newer server rows and takes everything else from the server', () => {
  const local = [row('a', '카페'), row('b', '식비'), row('gone', '교통')];
  const server = [row('a', '식비', 2), row('b', '쇼핑', 2), row('new', '기타')];

  expect(keepUnsavedRows(server, local, new Set(['a', 'gone']))).toEqual([
    local[0],
    server[1],
    server[2],
  ]);
  expect(keepUnsavedRows(server, local, new Set())).toEqual(server);
});

it('keeps an unsaved edit but takes whether the row is hidden from the server', () => {
  const local = { ...row('refund', '카페'), payerId: 'local-edit' };
  const server = { ...row('refund', '식비', 2), hidden: true };

  expect(keepUnsavedRows([server], [local], new Set(['refund']))).toEqual([
    { ...local, hidden: true },
  ]);
});

it('puts a saved transaction in place and carries its category and people to its refunds only', () => {
  const original = row('a', '카페');
  const refund = { ...row('refund', '기타'), kind: 'refund' as const, refundOf: 'a' };
  const editedElsewhere = { ...row('b', '식비'), payerId: 'local-edit' };
  const saved = {
    ...original,
    revision: 2,
    category: '식비' as const,
    groupCategoryId: 'household-food',
    payerId: 'payer',
    consumerId: 'consumer',
    classification: 'confirmed' as const,
  };

  expect(applySavedTransaction([original, refund, editedElsewhere], saved)).toEqual([
    saved,
    {
      ...refund,
      category: '식비',
      groupCategoryId: 'household-food',
      payerId: 'payer',
      consumerId: 'consumer',
    },
    editedElsewhere,
  ]);
});
