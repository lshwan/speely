import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { liveRefreshIntervalMs } from '../../../app/ledger/live-refresh';
import { accountSummarySchema, type TransactionInput } from '../../../domain/contracts';
import { captureSessionTickMs } from '../../../domain/capture-session';
import { seoulDate } from '../../../domain/ledger';
import type { LoadResponse, SessionClient } from './load-client';
import { waitUnlessStopped } from './stoppable-delay';

const manualSaveIntervalMs = 60_000;

const importIntervalMs = 180_000;

/** Registration and sign-in share the generator's address under `real` client addresses: wait out a 429 this many times. */
const rateLimitedRetries = 6;

/** A 429 without Retry-After waits out one whole rate-limit window. */
const rateLimitFallbackWaitSeconds = 60;

const syntheticPassword = 'load-test-password-123!';

const signedInSchema = z.object({ csrf: z.string(), user: z.object({ id: z.string() }) });

/** `account` is a session that can delete the account, whenever registration got that far. */
export type VirtualUserOutcome =
  | { type: 'ran'; account: SessionClient }
  | {
      type: 'failed';
      step: 'register' | 'sign-in' | 'account';
      status: number;
      account: SessionClient | undefined;
    };

type Ledger = { client: SessionClient; groupId: string; nextAmount: () => number };

async function retryRateLimited(
  send: () => Promise<LoadResponse>,
  signal: AbortSignal,
): Promise<LoadResponse> {
  let response = await send();

  for (let attempt = 0; attempt < rateLimitedRetries && response.status === 429; attempt++) {
    const waitMs = (response.retryAfterSeconds ?? rateLimitFallbackWaitSeconds) * 1000;
    if (!(await waitUnlessStopped(waitMs, signal))) return response;
    response = await send();
  }

  return response;
}

function syntheticRow(
  amount: number,
  source: TransactionInput['source'],
  today: string,
): TransactionInput {
  return {
    clientId: randomUUID(),
    merchant: `부하시험 상점 ${amount}`,
    issuer: '시험카드',
    amount,
    currency: 'KRW',
    date: today,
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '기타',
    classification: source === 'manual' ? 'confirmed' : 'suggested',
    source,
    sourceKey: null,
    refundOf: null,
  };
}

async function refreshLedger({ client, groupId }: Ledger): Promise<void> {
  const resources = ['transactions', 'dashboards', 'members', 'categories'] as const;
  await Promise.all(
    resources.map(resource =>
      client.request({
        route: `GET /api/groups/:groupId/${resource}`,
        path: `/api/groups/${groupId}/${resource}`,
      }),
    ),
  );
}

async function saveRows(ledger: Ledger, rowCount: number, route: string): Promise<void> {
  const today = seoulDate(new Date());
  const source = rowCount === 1 ? 'manual' : 'file';
  const transactions = Array.from({ length: rowCount }, () =>
    syntheticRow(ledger.nextAmount(), source, today),
  );

  await ledger.client.request({
    route,
    path: `/api/groups/${ledger.groupId}/transactions`,
    method: 'POST',
    body: { transactions },
  });
}

/** Repeats an activity until the run stops; the first run lands at a random point of the interval, so users do not move in step. */
async function repeatEvery(
  intervalMs: number,
  activity: () => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  let waitMs = randomInt(intervalMs);

  while (!signal.aborted) {
    if (!(await waitUnlessStopped(waitMs, signal))) return;
    await activity();
    waitMs = intervalMs;
  }
}

async function signUp(options: {
  register: SessionClient;
  signIn: SessionClient;
  userNumber: number;
  signal: AbortSignal;
}): Promise<VirtualUserOutcome> {
  const { register, signIn, userNumber, signal } = options;
  const email = `load-${userNumber}-${randomUUID()}@example.test`;
  const credentials = { email, password: syntheticPassword };

  const registered = await retryRateLimited(
    () =>
      register.request({
        route: 'POST /api/auth/register',
        path: '/api/auth/register',
        method: 'POST',
        body: { ...credentials, name: '부하시험' },
      }),
    signal,
  );
  const registration = signedInSchema.safeParse(registered.body);
  if (registered.status !== 200 || !registration.success)
    return { type: 'failed', step: 'register', status: registered.status, account: undefined };
  register.setCsrf(registration.data.csrf);

  // A second device signs in to the same account; that session drives the traffic.
  const signedIn = await retryRateLimited(
    () =>
      signIn.request({
        route: 'POST /api/auth/login',
        path: '/api/auth/login',
        method: 'POST',
        body: credentials,
      }),
    signal,
  );
  const session = signedInSchema.safeParse(signedIn.body);
  if (signedIn.status !== 200 || !session.success)
    return { type: 'failed', step: 'sign-in', status: signedIn.status, account: register };

  signIn.setCsrf(session.data.csrf);
  return { type: 'ran', account: signIn };
}

/** One person on the app: signs up, imports a statement, then polls and saves as the app does until the run stops. */
export async function runVirtualUser(options: {
  register: SessionClient;
  signIn: SessionClient;
  userNumber: number;
  importRows: number;
  signal: AbortSignal;
}): Promise<VirtualUserOutcome> {
  const { signIn: client, importRows, signal } = options;
  const signedUp = await signUp(options);
  if (signedUp.type === 'failed') return signedUp;

  const me = await client.request({ route: 'GET /api/me', path: '/api/me' });
  const summary = accountSummarySchema.safeParse(me.body);
  const personalLedger = summary.success
    ? summary.data.groups.find(group => group.ownerId === summary.data.user.id)
    : undefined;
  if (!personalLedger)
    return { type: 'failed', step: 'account', status: me.status, account: client };

  let rowsSaved = 0;
  const ledger: Ledger = {
    client,
    groupId: personalLedger.id,
    // Distinct amounts keep synthetic rows out of the duplicate review.
    nextAmount: () => 1000 + 10 * rowsSaved++,
  };

  await refreshLedger(ledger);
  await saveRows(ledger, importRows, 'POST /api/groups/:groupId/transactions (import)');

  await Promise.all([
    repeatEvery(
      captureSessionTickMs,
      async () => void (await client.request({ route: 'GET /api/me', path: '/api/me' })),
      signal,
    ),
    repeatEvery(liveRefreshIntervalMs, () => refreshLedger(ledger), signal),
    repeatEvery(
      manualSaveIntervalMs,
      () => saveRows(ledger, 1, 'POST /api/groups/:groupId/transactions (save)'),
      signal,
    ),
    repeatEvery(
      importIntervalMs,
      () => saveRows(ledger, importRows, 'POST /api/groups/:groupId/transactions (import)'),
      signal,
    ),
  ]);

  return signedUp;
}

/** Deletes a virtual user's account as the settings panel does; true when the server confirmed it. */
export async function deleteSyntheticAccount(client: SessionClient): Promise<boolean> {
  const response = await client.request({
    route: 'POST /api/account/delete',
    path: '/api/account/delete',
    method: 'POST',
    body: { currentPassword: syntheticPassword, confirmation: '계정과 데이터 삭제' },
  });
  return response.status === 200;
}
