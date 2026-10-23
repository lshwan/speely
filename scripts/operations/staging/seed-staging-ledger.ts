import { randomBytes, randomUUID } from 'node:crypto';
import type { TransactionInput } from '../../../domain/contracts';
import { seoulDate } from '../../../domain/ledger';
import { categorizeMerchants, personalGroupId, saveTransactions, signUp } from './staging-api';
import { stagingSettings, writeStagingRun } from './staging-run';

// Synthetic rows the infra checks follow through backup, restore, reboot and the Postgres cutover.
// The merchants also go to the real Jev for categories, which writes the anonymous categorization log.
const seedRows: ReadonlyArray<{ merchant: string; amountWon: number }> = Object.freeze([
  { merchant: '스타벅스 강남역점', amountWon: 5600 },
  { merchant: '카카오T 택시', amountWon: 13400 },
  { merchant: '이마트 성수점', amountWon: 42100 },
]);

function transactionInput(row: { merchant: string; amountWon: number }): TransactionInput {
  return {
    clientId: randomUUID(),
    merchant: row.merchant,
    issuer: '시험카드',
    amount: row.amountWon,
    currency: 'KRW',
    date: seoulDate(new Date()),
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '기타',
    classification: 'suggested',
    source: 'paste',
    sourceKey: null,
    refundOf: null,
  };
}

const settings = stagingSettings(process.env);

const account = {
  name: '스테이징 인프라 점검',
  email: `staging-infra-${randomUUID()}@example.com`,
  password: randomBytes(18).toString('base64url'),
};

const session = await signUp(settings.origin, account);

const groupId = await personalGroupId(session, session.userId);

const inputs = seedRows.map(transactionInput);

await saveTransactions(session, groupId, inputs);

await categorizeMerchants(
  session,
  seedRows.map(row => row.merchant),
);

await writeStagingRun(settings, {
  account,
  userId: session.userId,
  groupId,
  transactions: inputs.map(input => ({
    clientId: input.clientId,
    merchant: input.merchant,
    amountWon: input.amount,
  })),
});

console.log(JSON.stringify({ seeded: inputs.length, groupId, categorized: seedRows.length }));
