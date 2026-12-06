import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type * as FastifyModule from 'fastify';
import type { FastifyHttpOptions, LightMyRequestResponse } from 'fastify';
import { createApp } from '../../server/app';
import type { BusinessEvent } from '../../server/telemetry/log-records';
import { expectedCheckpoint } from '../../scripts/operations/staging/acceptance-flows';
import { categoryConsentVersion } from '../../domain/jev-category';
import { template } from '../../domain/templates';
import { capturedLog } from './captured-log';
import { jevDouble } from './jev-double';
import { openTestStore } from './test-store';

const registered = vi.hoisted(() => ({ routes: new Set<string>() }));

vi.mock('fastify', async importOriginal => {
  const actual = await importOriginal<typeof FastifyModule>();
  function recordingFastify(options: FastifyHttpOptions<Server>) {
    const app = actual.fastify(options);
    app.addHook('onRoute', route => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      for (const method of methods) registered.routes.add(`${method} ${route.url}`);
    });
    return app;
  }
  return { ...actual, default: recordingFastify, fastify: recordingFastify };
});

type CheckpointEvent = BusinessEvent['event'];

/** The checkpoints a route may log when it answers below 400; the staging tracer requires one of them. */
const successCheckpoints: Readonly<Record<string, readonly CheckpointEvent[]>> = {
  'POST /api/account/delete': ['account.deleted'],
  'POST /api/account/device-erasure-key': ['account.device_erasure_key_linked'],
  'POST /api/account/email-verification/confirm': ['account.verified'],
  'POST /api/account/email-verification/request': ['account.verification_requested'],
  'POST /api/auth/login': ['account.signed_in'],
  'POST /api/auth/logout': ['account.signed_out'],
  'POST /api/auth/password': ['account.password_changed'],
  'POST /api/auth/recovery/confirm': ['account.password_reset'],
  'POST /api/auth/recovery/request': ['account.recovery_requested'],
  'POST /api/auth/register': ['account.registered'],
  'PUT /api/consent': ['consent.granted', 'consent.withdrawn'],
  'PUT /api/consent/categories': ['consent.granted', 'consent.already_granted'],
  'POST /api/extraction/columns': ['jev.call'],
  'POST /api/extraction/read': ['jev.call'],
  'POST /api/groups': ['ledger.created'],
  'POST /api/groups/:groupId/categories': ['ledger.category_added'],
  'PUT /api/groups/:groupId/categories/:categoryId': ['ledger.category_updated'],
  'POST /api/groups/:groupId/chat': ['jev.call'],
  'PUT /api/groups/:groupId/dashboards/:dashboardId': ['dashboard.saved'],
  'POST /api/groups/:groupId/design/guard': ['jev.call'],
  'POST /api/groups/:groupId/design/review': ['design.reviewed'],
  'POST /api/groups/:groupId/invites': ['ledger.invite_created'],
  'POST /api/groups/:groupId/invites/revoke': ['ledger.invite_revoked'],
  'POST /api/groups/:groupId/leave': ['ledger.member_left'],
  'POST /api/groups/:groupId/rules': ['rule.added'],
  'DELETE /api/groups/:groupId/rules/:ruleId': ['rule.deleted'],
  'POST /api/groups/:groupId/transactions': ['transactions.saved'],
  'PATCH /api/groups/:groupId/transactions/:transactionId': ['transaction.updated'],
  'PUT /api/groups/:groupId/transactions/:transactionId/hidden': ['transaction.updated'],
  'PUT /api/groups/:groupId/transactions/:transactionId/people': ['transaction.updated'],
  'POST /api/invites/join': ['ledger.member_joined'],
};

const origin = 'http://127.0.0.1:5173';

const password = 'synthetic-password-123!';

const newPassword = 'synthetic-password-456!';

type LogLine = Record<string, unknown>;

/** One answered request and the checkpoints logged while it ran. */
type AnsweredRequest = { route: string; status: number; checkpoints: string[] };

function isStateChange(route: string): boolean {
  const [method, path] = route.split(' ');
  return expectedCheckpoint({ method, route: path, status: 200, latencyMs: 0 }) === 'state-change';
}

/** Requests run one at a time, so each request line closes the events logged since the previous one. */
function answeredRequestsOf(lines: readonly LogLine[]): AnsweredRequest[] {
  const answered: AnsweredRequest[] = [];
  let pending: string[] = [];
  for (const line of lines) {
    if (line.event !== 'http.request') {
      pending = [...pending, String(line.event)];
      continue;
    }
    const route = `${String(line.method)} ${String(line.route)}`;
    answered.push({ route, status: Number(line.status), checkpoints: pending });
    pending = [];
  }
  return answered;
}

function headersOf(response: LightMyRequestResponse): Record<string, string> {
  const cookie = response.cookies.map(entry => `${entry.name}=${entry.value}`).join('; ');
  return { origin, cookie, 'x-csrf-token': String(response.json().csrf) };
}

function syntheticTransaction() {
  return {
    clientId: randomUUID(),
    merchant: '동네마트',
    issuer: '삼성',
    amount: 7000,
    currency: 'KRW',
    date: '2026-10-20',
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '식비',
    classification: 'confirmed',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
  };
}

const declinedNouls: ReadonlySet<string> = new Set(['otherPurpose']);

const syntheticJev = jevDouble((name, options) => {
  if (options.length === 0) return declinedNouls.has(name) ? 0.05 : 0.9;
  return options.includes('none') ? 'none' : options[0];
});

async function startSweepServer() {
  const { logger, lines } = capturedLog('info');
  const mail = { verification: '', recovery: '' };
  const server = await createApp({
    store: await openTestStore(),
    logger,
    jevApiKey: 'synthetic-key',
    jevFetch: syntheticJev,
    verificationMail: {
      sendVerification: async message => void (mail.verification = message.token),
    },
    recoveryMail: { sendPasswordReset: async message => void (mail.recovery = message.token) },
  });
  const send = (
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    options: { headers?: Record<string, string>; payload?: object } = {},
  ) =>
    server.app.inject({
      method,
      url,
      headers: options.headers ?? { origin },
      ...(options.payload ? { payload: options.payload } : {}),
    });
  return { server, lines, mail, send };
}

type Sweep = Awaited<ReturnType<typeof startSweepServer>>;

async function signUp({ send }: Sweep, email: string) {
  const response = await send('POST', '/api/auth/register', {
    payload: { name: '김가계', email, password },
  });
  return { id: String(response.json().user.id), headers: headersOf(response) };
}

async function driveLedger(sweep: Sweep, headers: Record<string, string>, partnerEmail: string) {
  const { send } = sweep;
  const ledgerId = (
    await send('POST', '/api/groups', { headers, payload: { name: '가계부' } })
  ).json().id;
  const ledger = `/api/groups/${ledgerId}`;

  const category = await send('POST', `${ledger}/categories`, {
    headers,
    payload: { name: '간식', baseCategory: '식비' },
  });
  await send('PUT', `${ledger}/categories/${category.json().id}`, {
    headers,
    payload: { name: '학교 간식', archived: false, revision: 1 },
  });

  const revoked = await send('POST', `${ledger}/invites`, { headers });
  await send('POST', `${ledger}/invites/revoke`, {
    headers,
    payload: { inviteId: revoked.json().id },
  });

  const rule = await send('POST', `${ledger}/rules`, {
    headers,
    payload: {
      merchantContains: '마트',
      maxAmount: null,
      startHour: null,
      endHour: null,
      category: '식비',
    },
  });
  await send('DELETE', `${ledger}/rules/${rule.json().id}`, { headers });

  const saved = await send('POST', `${ledger}/transactions`, {
    headers,
    payload: { transactions: [syntheticTransaction()] },
  });
  const transaction = `${ledger}/transactions/${saved.json()[0].transaction.id}`;
  await send('PATCH', transaction, { headers, payload: { revision: 1, category: '쇼핑' } });
  await send('PUT', `${transaction}/people`, {
    headers,
    payload: { revision: 2, payerId: null, consumerId: null },
  });
  await send('PUT', `${transaction}/hidden`, { headers, payload: { hidden: true } });

  await send('PUT', `${ledger}/dashboards/${randomUUID()}`, {
    headers,
    payload: { revision: 0, document: template('paper') },
  });

  const invite = await send('POST', `${ledger}/invites`, { headers });
  const partner = await signUp(sweep, partnerEmail);
  await send('POST', '/api/invites/join', {
    headers: partner.headers,
    payload: { token: invite.json().token },
  });
  await send('POST', `${ledger}/leave`, { headers: partner.headers });

  return ledger;
}

async function driveJev({ send }: Sweep, headers: Record<string, string>, ledger: string) {
  await send('POST', '/api/extraction/read', {
    headers,
    payload: { text: '삼성카드 승인 7,000원 10/20 12:00 동네마트' },
  });
  await send('POST', '/api/extraction/columns', {
    headers,
    payload: { headers: ['이용일', '가맹점', '금액'] },
  });
  await send('POST', `${ledger}/chat`, { headers, payload: { prompt: '이번 달 식비' } });
  await send('POST', `${ledger}/design/guard`, { headers, payload: { request: '이번 달 요약' } });
  for (const texts of [['이번 달 요약'], ['   ']])
    await send('POST', `${ledger}/design/review`, {
      headers,
      payload: { request: '이번 달 요약', texts },
    });
}

async function driveAccount(
  sweep: Sweep,
  owner: { id: string; headers: Record<string, string> },
  email: string,
) {
  const { send, mail } = sweep;
  const { headers } = owner;
  await send('PUT', '/api/consent', {
    headers,
    payload: { enabled: true, version: 'patterns-v1' },
  });
  await send('PUT', '/api/consent', {
    headers,
    payload: { enabled: false, version: 'patterns-v1' },
  });

  const receiptToken = 'c'.repeat(64);
  for (let i = 0; i < 2; i++) {
    await send('PUT', '/api/consent/categories', {
      headers,
      payload: { version: categoryConsentVersion },
    });
    await send('POST', '/api/account/device-erasure-key', {
      headers,
      payload: { ownerId: owner.id, receiptToken },
    });
  }

  await send('POST', '/api/account/email-verification/request', {
    headers,
    payload: { currentPassword: password },
  });
  await send('POST', '/api/account/email-verification/confirm', {
    headers,
    payload: { token: mail.verification },
  });

  for (const address of [email, email, 'absent@example.test'])
    await send('POST', '/api/auth/recovery/request', { payload: { email: address } });
  await send('POST', '/api/auth/recovery/confirm', {
    payload: { token: mail.recovery, newPassword },
  });

  const signedIn = await send('POST', '/api/auth/login', {
    payload: { email, password: newPassword },
  });
  const changed = await send('POST', '/api/auth/password', {
    headers: headersOf(signedIn),
    payload: { currentPassword: newPassword, newPassword: password },
  });
  await send('POST', '/api/auth/logout', { headers: headersOf(changed) });

  const again = await send('POST', '/api/auth/login', { payload: { email, password } });
  await send('POST', '/api/account/delete', {
    headers: headersOf(again),
    payload: { currentPassword: password, confirmation: '계정과 데이터 삭제' },
  });
}

it('names the checkpoint of every route the staging tracer expects a state change from', async () => {
  const sweep = await startSweepServer();
  try {
    await sweep.server.app.ready();
    const stateChangeRoutes = [...registered.routes].filter(isStateChange).sort();
    expect(stateChangeRoutes).toEqual(Object.keys(successCheckpoints).sort());
  } finally {
    await sweep.server.app.close();
    await sweep.server.store.close();
  }
});

it('logs a named checkpoint on every successful state change a full flow passes', async () => {
  const sweep = await startSweepServer();
  try {
    const email = 'household.owner@example.test';
    const owner = await signUp(sweep, email);
    const ledger = await driveLedger(sweep, owner.headers, 'household.partner@example.test');
    await driveJev(sweep, owner.headers, ledger);
    await driveAccount(sweep, owner, email);

    const answered = answeredRequestsOf(sweep.lines);
    expect(answered.filter(request => request.status >= 400)).toEqual([]);
    const succeeded = answered.filter(request => isStateChange(request.route));
    const silent = succeeded.filter(
      request =>
        !request.checkpoints.some(event =>
          (successCheckpoints[request.route] ?? []).some(expected => expected === event),
        ),
    );
    expect(silent).toEqual([]);
    expect([...new Set(succeeded.map(request => request.route))].sort()).toEqual(
      Object.keys(successCheckpoints).sort(),
    );
  } finally {
    await sweep.server.app.close();
    await sweep.server.store.close();
  }
});
