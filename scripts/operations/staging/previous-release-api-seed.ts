import { randomBytes, randomUUID } from 'node:crypto';
import type { TransactionInput } from '../../../domain/contracts';
import { seoulDate } from '../../../domain/ledger';
import type { KeptAccount } from '../../../tests/acceptance/helpers/kept-accounts';
import { personalGroupId, saveTransactions, signUp } from './staging-api';

// The upgrade rehearsal's screen-free seed, for a previous release older than the rehearsal's case list: the
// candidate's specs drive that release's screens and may fail before they create anything, so this account is
// made through the API alone, with only what every release accepts (sign-up without the categorization agreement,
// purchases in the personal ledger). The snapshot then has something to compare after the switch.

const apiSeedRows: ReadonlyArray<{ merchant: string; amountWon: number }> = Object.freeze([
  { merchant: '이전릴리스 카페', amountWon: 4800 },
  { merchant: '이전릴리스 마트', amountWon: 31200 },
  { merchant: '이전릴리스 서점', amountWon: 16500 },
]);

const passwordBytes = 18;

function apiSeedTransaction(
  row: { merchant: string; amountWon: number },
  date: string,
): TransactionInput {
  return {
    clientId: randomUUID(),
    merchant: row.merchant,
    issuer: '시험카드',
    amount: row.amountWon,
    currency: 'KRW',
    date,
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '기타',
    classification: 'confirmed',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
  };
}

/** Signs a new synthetic account up on the deployment and saves its purchases; returns it as a kept account. */
export async function seedPreviousReleaseThroughApi(
  origin: string,
  now: Date,
): Promise<KeptAccount> {
  const account = {
    name: '이전 릴리스 API 시드',
    email: `previous-release-seed-${randomUUID()}@example.com`,
    password: randomBytes(passwordBytes).toString('base64url'),
  };
  const session = await signUp(origin, account, 'never-agreed');
  const groupId = await personalGroupId(session, session.userId);
  const date = seoulDate(now);
  await saveTransactions(
    session,
    groupId,
    apiSeedRows.map(row => apiSeedTransaction(row, date)),
  );
  return { name: account.name, email: account.email, passwords: [account.password] };
}
