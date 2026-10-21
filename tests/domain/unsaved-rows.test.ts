import { expect, it } from 'vitest';
import type { Transaction } from '../../domain/contracts';
import { keepUnsavedRows } from '../../domain/unsaved-rows';

function row(id: string, category: Transaction['category'], revision = 1): Transaction {
  return {
    id,
    ownerId: 'owner',
    groupId: 'group',
    revision,
    createdAt: '2026-10-21T00:00:00.000Z',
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
