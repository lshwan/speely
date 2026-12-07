import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../../server/app';
import { accountSummarySchema, memberSchema, transactionSaveLimit } from '../../domain/contracts';
import { recoveryRequestPath } from '../../server/account/password-recovery-api';
import { openTestStore } from './test-store';
import { addRule, importTransactions, listTransactions } from '../../server/ledger/service';
import { ledgerIdSchema } from '../../server/ids';
import {
  cancelInvite,
  createInvite,
  joinLedger,
  leaveLedger,
  listLedgerMembers,
  listLedgers,
} from '../../server/groups/service';
import { readPatternConsent } from '../../server/account/service';

let server: Awaited<ReturnType<typeof createApp>>;

const origin = 'http://127.0.0.1:5173';

beforeEach(async () => {
  server = await createApp({ store: await openTestStore() });
});

afterEach(async () => {
  await server.app.close();
  await server.store.close();
});

async function register(email: string) {
  const response = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '테스트', email, password: 'test-password-123!' },
  });

  expect(response.statusCode).toBe(200);
  const cookie = response.cookies.map(c => `${c.name}=${c.value}`).join('; ');

  return {
    headers: { origin, cookie, 'x-csrf-token': response.json().csrf },
    userId: response.json().user.id,
  };
}

it('refuses account and ledger names holding a NUL character, which Postgres text cannot store', async () => {
  const registration = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '테스\u0000트', email: 'nul@example.test', password: 'test-password-123!' },
  });
  expect(registration.statusCode).toBe(400);

  const owner = await register('owner@example.test');
  const group = await server.app.inject({
    method: 'POST',
    url: '/api/groups',
    headers: owner.headers,
    payload: { name: '가계\u0000부' },
  });
  expect(group.statusCode).toBe(400);
});

it('answers a signed-in call to an unknown route with fixed Korean text, not the framework default', async () => {
  const owner = await register('unknown-route@example.test');
  const response = await server.app.inject({
    method: 'POST',
    url: '/api/no-such-route',
    headers: owner.headers,
  });
  expect(response.statusCode).toBe(404);
  expect(response.json()).toEqual({
    error: '요청한 기능을 찾지 못했어요. 앱을 최신 버전으로 업데이트해 주세요.',
  });
});

it('answers a missing web page with a plain 404, keeping the app message for the API', async () => {
  const response = await server.app.inject({ method: 'GET', url: '/robots.txt' });
  expect(response.statusCode).toBe(404);
  expect(response.headers['content-type']).toContain('text/plain');
  expect(response.body).toBe('Not Found');
});

it('refuses a blank sign-up name by field and stores a padded one trimmed', async () => {
  const blank = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '   ', email: 'blank-name@example.test', password: 'test-password-123!' },
  });
  expect(blank.statusCode).toBe(400);
  expect(blank.json()).toEqual({ error: '입력 형식을 확인하세요.', fields: ['name'] });

  const padded = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: {
      name: '  가계부 주인 ',
      email: 'padded-name@example.test',
      password: 'test-password-123!',
    },
  });
  expect(padded.statusCode).toBe(200);
  expect(padded.json().user.name).toBe('가계부 주인');
});

it('requires authentication and rejects cross-origin and missing-CSRF writes', async () => {
  expect((await server.app.inject('/api/me')).statusCode).toBe(401);
  const a = await register('a@example.test');
  const cookie = a.headers.cookie;

  expect(
    (
      await server.app.inject({
        method: 'PUT',
        url: '/api/consent',
        headers: { origin, cookie },
        payload: { enabled: true, version: 'patterns-v1' },
      })
    ).statusCode,
  ).toBe(403);

  expect(
    (
      await server.app.inject({
        method: 'PUT',
        url: '/api/consent',
        headers: { ...a.headers, origin: 'https://evil.test' },
        payload: { enabled: true, version: 'patterns-v1' },
      })
    ).statusCode,
  ).toBe(403);

  expect((await readPatternConsent(server.store, a.userId)).enabled).toBe(false);
});

it('serves account and member responses that satisfy the shared client contracts', async () => {
  const a = await register('contract@example.test');
  const me = await server.app.inject({ url: '/api/me', headers: a.headers });
  const summary = accountSummarySchema.parse(me.json());
  expect(summary.user.id).toBe(a.userId);
  expect(summary.consent).toEqual({ enabled: false, version: 'patterns-v1', updatedAt: null });
  const members = await server.app.inject({
    url: `/api/groups/${summary.groups[0].id}/members`,
    headers: a.headers,
  });
  expect(
    memberSchema
      .array()
      .parse(members.json())
      .map(member => member.id),
  ).toEqual([a.userId]);
});

it('protects every group resource from an unrelated authenticated user', async () => {
  const a = await register('a@example.test');
  const c = await register('c@example.test');

  const me = await server.app.inject({ url: '/api/me', headers: a.headers });
  const groupId = me.json().groups[0].id;

  for (const resource of ['transactions', 'members', 'rules', 'dashboards', 'categories']) {
    const response = await server.app.inject({
      url: `/api/groups/${groupId}/${resource}`,
      headers: c.headers,
    });
    expect(response.statusCode, resource).toBe(404);
  }

  expect(
    (
      await server.app.inject({
        method: 'POST',
        url: `/api/groups/${groupId}/invites`,
        headers: c.headers,
      })
    ).statusCode,
  ).toBe(404);
});

it('uses httpOnly cookies and invalidates sessions at logout', async () => {
  const response = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '테스트', email: 'a@example.test', password: 'test-password-123!' },
  });

  expect(response.headers['set-cookie']).toContain('HttpOnly');
  expect(response.headers['set-cookie']).toContain('SameSite=Strict');

  const headers = {
    origin,
    cookie: `speely_session=${response.cookies[0].value}`,
    'x-csrf-token': response.json().csrf,
  };

  expect(
    (await server.app.inject({ method: 'POST', url: '/api/auth/logout', headers })).statusCode,
  ).toBe(200);
  expect((await server.app.inject({ url: '/api/me', headers })).statusCode).toBe(401);
});

it('rejects SQL-shaped credentials and unknown private payload fields', async () => {
  const response = await server.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { origin },
    payload: { email: "' OR 1=1 --", password: 'test-password-123!' },
  });

  expect(response.statusCode).toBe(400);
  const a = await register('a@example.test');

  expect(
    (
      await server.app.inject({
        method: 'PUT',
        url: '/api/consent',
        headers: a.headers,
        payload: { enabled: true, version: 'patterns-v1', rawSms: 'secret' },
      })
    ).statusCode,
  ).toBe(400);
});

it('authorizes AI routes before model invocation and restricts rule deletion to its owner', async () => {
  const a = await register('owner@example.test');
  const b = await register('outsider@example.test');

  const group = ledgerIdSchema.parse((await listLedgers(server.store, a.userId))[0].id);
  const rule = await addRule(server.store, {
    accountId: a.userId,
    ledgerId: group,
    rule: {
      merchantContains: '카페',
      maxAmount: null,
      startHour: null,
      endHour: null,
      category: '카페',
    },
  });
  await joinLedger(
    server.store,
    b.userId,
    (await createInvite(server.store, a.userId, group)).token,
  );
  expect(
    (
      await server.app.inject({
        method: 'DELETE',
        url: `/api/groups/${group}/rules/${rule.id}`,
        headers: b.headers,
      })
    ).statusCode,
  ).toBe(404);
  expect(
    (
      await server.app.inject({
        method: 'DELETE',
        url: `/api/groups/${group}/rules/${rule.id}`,
        headers: a.headers,
      })
    ).statusCode,
  ).toBe(200);
  await leaveLedger(server.store, b.userId, group);
  expect(
    (
      await server.app.inject({
        method: 'POST',
        url: `/api/groups/${group}/chat`,
        headers: b.headers,
        payload: { prompt: '소비 합계' },
      })
    ).statusCode,
  ).toBe(404);
  expect(
    (
      await server.app.inject({
        method: 'POST',
        url: `/api/groups/${group}/chat`,
        headers: a.headers,
        payload: { prompt: '소비 합계' },
      })
    ).statusCode,
  ).toBe(503);
});

it('limits requests by the real peer and ignores spoofed forwarding headers', async () => {
  for (let i = 0; i < 180; i++)
    expect((await server.app.inject('/api/health')).statusCode).toBe(200);
  const blocked = await server.app.inject({
    url: '/api/health',
    headers: { 'x-forwarded-for': '203.0.113.15' },
  });
  expect(blocked.statusCode).toBe(429);
  expect(Number(blocked.headers['x-ratelimit-remaining'])).toBe(0);
  expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
});

it('budgets signed-in requests per account across devices, apart from neighbours and credential limits', async () => {
  const sharedAddress = '198.51.100.20';
  const owner = await register('two-devices@example.test');
  const neighbour = await register('neighbour@example.test');
  const groupId = ledgerIdSchema.parse((await listLedgers(server.store, owner.userId))[0].id);

  const read = (headers: Record<string, string>, remoteAddress: string, resource: string) =>
    server.app.inject({ url: `/api/groups/${groupId}/${resource}`, headers, remoteAddress });

  const statuses: number[] = [];

  // One account read from two addresses; only the later fresh-address 429 proves the bucket is per account.
  for (let i = 0; i < 30; i++)
    for (const device of ['198.51.100.20', '203.0.113.40'])
      for (const resource of ['transactions', 'members', 'categories', 'dashboards'])
        statuses.push((await read(owner.headers, device, resource)).statusCode);

  expect(statuses.filter(status => status !== 200)).toEqual([]);

  for (let i = statuses.length; i < 300; i++)
    await read(owner.headers, sharedAddress, 'transactions');
  expect((await read(owner.headers, '192.0.2.77', 'transactions')).statusCode).toBe(429);

  const neighbourGroup = ledgerIdSchema.parse(
    (await listLedgers(server.store, neighbour.userId))[0].id,
  );
  expect(
    (
      await server.app.inject({
        url: `/api/groups/${neighbourGroup}/transactions`,
        headers: neighbour.headers,
        remoteAddress: sharedAddress,
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (await server.app.inject({ url: '/api/health', remoteAddress: sharedAddress })).statusCode,
  ).toBe(200);

  const deletionStatuses: number[] = [];

  for (const device of ['198.51.100.20', '203.0.113.40', '198.51.100.20'])
    for (let i = 0; i < 2; i++) {
      const response = await server.app.inject({
        method: 'POST',
        url: '/api/account/delete',
        remoteAddress: device,
        headers: neighbour.headers,
        payload: { currentPassword: 'wrong-password-123!' },
      });

      deletionStatuses.push(response.statusCode);
    }

  expect(deletionStatuses.slice(0, 5).every(status => status !== 429)).toBe(true);
  expect(deletionStatuses[5]).toBe(429);

  const passwordStatuses: number[] = [];

  for (const headers of [owner.headers, neighbour.headers])
    for (let i = 0; i < 3; i++) {
      const response = await server.app.inject({
        method: 'POST',
        url: '/api/auth/password',
        remoteAddress: sharedAddress,
        headers,
        payload: { currentPassword: 'wrong-password-123!', newPassword: 'next-password-123!' },
      });

      passwordStatuses.push(response.statusCode);
    }

  expect(passwordStatuses.slice(0, 5).every(status => status !== 429)).toBe(true);
  expect(passwordStatuses[5]).toBe(429);
});

it('refuses an over-limit transaction save by its size alone, with the fixed message and field path', async () => {
  const owner = await register('save-limit@example.test');
  const group = ledgerIdSchema.parse((await listLedgers(server.store, owner.userId))[0].id);
  const validRow = {
    merchant: '한도시험카페',
    issuer: '삼성',
    amount: 4500,
    currency: 'KRW',
    date: '2026-09-08',
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '카페',
    classification: 'suggested',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
  };
  const rows = Array.from({ length: transactionSaveLimit + 1 }, (_, index) => ({
    ...validRow,
    clientId: crypto.randomUUID(),
    amount: index === 1 ? 'not-an-amount' : validRow.amount,
  }));
  const post = (transactions: ReadonlyArray<Record<string, unknown>>) =>
    server.app.inject({
      method: 'POST',
      url: `/api/groups/${group}/transactions`,
      headers: owner.headers,
      payload: { transactions },
    });

  const oversized = await post(rows);
  expect(oversized.statusCode).toBe(400);
  expect(oversized.json()).toEqual({ error: '입력 형식을 확인하세요.', fields: ['transactions'] });

  const inBounds = await post(rows.slice(0, 2));
  expect(inBounds.statusCode).toBe(400);
  expect(inBounds.json()).toEqual({
    error: '입력 형식을 확인하세요.',
    fields: ['transactions.1.amount'],
  });
  expect(await listTransactions(server.store, owner.userId, group)).toHaveLength(0);
});

it('returns structured duplicate review without inserting and accepts cross-source confirmation', async () => {
  const a = await register('duplicate@example.test');
  const group = ledgerIdSchema.parse((await listLedgers(server.store, a.userId))[0].id);

  const row = {
    clientId: crypto.randomUUID(),
    merchant: '테스트카페',
    issuer: '삼성',
    amount: 5000,
    currency: 'KRW',
    date: '2026-09-08',
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '카페',
    classification: 'suggested',
    source: 'sms',
    sourceKey: 'a'.repeat(64),
    refundOf: null,
  };

  const url = `/api/groups/${group}/transactions`;
  const post = (payload: Record<string, unknown>) =>
    server.app.inject({ method: 'POST', url, headers: a.headers, payload });
  const original = await post({ transactions: [row] });
  expect(original.statusCode).toBe(200);

  const file = {
    ...row,
    clientId: crypto.randomUUID(),
    source: 'file',
    sourceKey: 'b'.repeat(64),
    time: null,
    merchant: '카드표 가맹점',
  };

  const review = await post({ transactions: [file] });
  expect(review.statusCode).toBe(409);
  expect(review.json().duplicateReviews[0].candidates[0].target).toEqual({
    type: 'existing',
    id: original.json()[0].transaction.id,
  });
  expect(await listTransactions(server.store, a.userId, group)).toHaveLength(1);

  const saved = await post({
    transactions: [file],
    resolutions: [
      {
        clientId: file.clientId,
        action: 'same',
        target: review.json().duplicateReviews[0].candidates[0].target,
      },
    ],
  });

  expect(saved.statusCode).toBe(200);
  expect(saved.json()[0].duplicate).toBe(true);
  const replay = await post({ transactions: [{ ...file, clientId: crypto.randomUUID() }] });
  expect(replay.statusCode).toBe(200);
  expect(replay.json()[0].transaction.id).toBe(original.json()[0].transaction.id);
  expect(await listTransactions(server.store, a.userId, group)).toHaveLength(1);
});

it('guards people updates at HTTP boundaries and preserves the ledger after rejected writes', async () => {
  const a = await register('recorder@example.test');
  const b = await register('spender@example.test');
  const c = await register('external@example.test');
  const group = ledgerIdSchema.parse((await listLedgers(server.store, a.userId))[0].id);
  await joinLedger(
    server.store,
    b.userId,
    (await createInvite(server.store, a.userId, group)).token,
  );

  const created = await server.app.inject({
    method: 'POST',
    url: `/api/groups/${group}/transactions`,
    headers: a.headers,
    payload: {
      transactions: [
        {
          clientId: crypto.randomUUID(),
          merchant: '보안시험카페',
          issuer: '삼성',
          amount: 7300,
          currency: 'KRW',
          date: '2026-09-08',
          time: '12:00',
          kind: 'purchase',
          installments: 1,
          category: '카페',
          classification: 'suggested',
          source: 'manual',
          sourceKey: null,
          refundOf: null,
          payerId: a.userId,
          consumerId: b.userId,
        },
      ],
    },
  });

  expect(created.statusCode).toBe(200);
  const original = created.json()[0].transaction;
  const url = `/api/groups/${group}/transactions/${original.id}/people`;
  const payload = { revision: original.revision, payerId: a.userId, consumerId: a.userId };
  const unchanged = async () =>
    expect(await listTransactions(server.store, a.userId, group)).toEqual([original]);

  for (const [headers, status] of [
    [{ origin }, 401],
    [{ origin, cookie: a.headers.cookie }, 403],
    [{ ...a.headers, origin: 'https://evil.test' }, 403],
    [b.headers, 404],
    [c.headers, 404],
  ] as const) {
    expect((await server.app.inject({ method: 'PUT', url, headers, payload })).statusCode).toBe(
      status,
    );
    await unchanged();
  }

  for (const invalid of [
    { ...payload, consumerId: c.userId },
    { ...payload, payerId: c.userId },
  ]) {
    expect(
      (await server.app.inject({ method: 'PUT', url, headers: a.headers, payload: invalid }))
        .statusCode,
    ).toBe(404);
    await unchanged();
  }

  for (const invalid of [
    { ...payload, ownerId: b.userId },
    { ...payload, amount: 1 },
    { ...payload, consumerId: "' OR 1=1 --" },
    { ...payload, revision: 0 },
  ]) {
    expect(
      (await server.app.inject({ method: 'PUT', url, headers: a.headers, payload: invalid }))
        .statusCode,
    ).toBe(400);
    await unchanged();
  }

  const saved = await server.app.inject({ method: 'PUT', url, headers: a.headers, payload });
  expect(saved.statusCode).toBe(200);

  expect(saved.json()).toMatchObject({
    ownerId: a.userId,
    consumerId: a.userId,
    amount: 7300,
    classification: 'suggested',
    revision: original.revision + 1,
  });

  expect(
    (await server.app.inject({ method: 'PUT', url, headers: a.headers, payload })).statusCode,
  ).toBe(409);
  expect(await listTransactions(server.store, a.userId, group)).toEqual([saved.json()]);
});

it('only lets the issuing member revoke an invite and keeps joined members intact', async () => {
  const a = await register('inviter@example.test');
  const b = await register('invite-member@example.test');
  const c = await register('invite-guest@example.test');

  const group = ledgerIdSchema.parse((await listLedgers(server.store, a.userId))[0].id);
  await joinLedger(
    server.store,
    b.userId,
    (await createInvite(server.store, a.userId, group)).token,
  );
  const invite = await createInvite(server.store, a.userId, group);
  const url = `/api/groups/${group}/invites/revoke`;
  const payload = { inviteId: invite.id };

  for (const headers of [b.headers, c.headers])
    expect((await server.app.inject({ method: 'POST', url, headers, payload })).statusCode).toBe(
      404,
    );

  expect(
    (
      await server.app.inject({
        method: 'POST',
        url,
        headers: { origin, cookie: a.headers.cookie },
        payload,
      })
    ).statusCode,
  ).toBe(403);
  // A rejected revocation must leave the invitation usable.
  expect(
    (
      await server.app.inject({
        method: 'POST',
        url: '/api/invites/join',
        headers: c.headers,
        payload: { token: invite.token },
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (await server.app.inject({ method: 'POST', url, headers: a.headers, payload })).statusCode,
  ).toBe(200);
  expect(await listLedgerMembers(server.store, a.userId, group)).toHaveLength(3);
  const next = await createInvite(server.store, a.userId, group);
  const cancel = () =>
    server.app.inject({ method: 'POST', url, headers: a.headers, payload: { inviteId: next.id } });

  expect((await cancel()).statusCode).toBe(200);
  expect((await cancel()).statusCode).toBe(200);

  expect(
    (
      await server.app.inject({
        method: 'POST',
        url: '/api/invites/join',
        headers: c.headers,
        payload: { token: next.token },
      })
    ).statusCode,
  ).toBe(400);
  const another = String((await listLedgers(server.store, b.userId)).find(g => g.id !== group)!.id);

  expect(
    (
      await server.app.inject({
        method: 'POST',
        url: `/api/groups/${another}/invites/revoke`,
        headers: b.headers,
        payload: { inviteId: next.id },
      })
    ).statusCode,
  ).toBe(404);
});

it('refuses a join with the true reason, next to a code that stays usable when the joiner caused it', async () => {
  const owner = await register('join-owner@example.test');
  const member = await register('join-member@example.test');
  const guest = await register('join-guest@example.test');
  const group = ledgerIdSchema.parse((await listLedgers(server.store, owner.userId))[0].id);
  await joinLedger(
    server.store,
    member.userId,
    (await createInvite(server.store, owner.userId, group)).token,
  );
  const join = (headers: typeof guest.headers, token: string) =>
    server.app.inject({ method: 'POST', url: '/api/invites/join', headers, payload: { token } });
  const refusal = async (headers: typeof guest.headers, token: string) => {
    const response = await join(headers, token);
    return { status: response.statusCode, error: response.json().error };
  };

  const open = await createInvite(server.store, owner.userId, group);
  expect(await refusal(owner.headers, open.token)).toEqual({
    status: 409,
    error: '내가 만든 초대 코드예요.',
  });
  expect(await refusal(member.headers, open.token)).toEqual({
    status: 409,
    error: '이미 함께 쓰는 가계부예요.',
  });
  expect(await refusal(guest.headers, 'never-issued-invite-code-000')).toEqual({
    status: 400,
    error: '없는 초대 코드예요.',
  });
  expect((await join(guest.headers, open.token)).statusCode).toBe(200);
  const stranger = await register('join-stranger@example.test');
  expect(await refusal(stranger.headers, open.token)).toEqual({
    status: 400,
    error: '이미 사용된 초대 코드예요.',
  });

  const cancelled = await createInvite(server.store, owner.userId, group);
  await cancelInvite(server.store, {
    accountId: owner.userId,
    ledgerId: group,
    invite: { type: 'id', inviteId: cancelled.id },
  });
  expect(await refusal(stranger.headers, cancelled.token)).toEqual({
    status: 400,
    error: '취소된 초대 코드예요.',
  });

  const memberInvite = await createInvite(server.store, member.userId, group);
  await leaveLedger(server.store, member.userId, group);
  expect(await refusal(stranger.headers, memberInvite.token)).toEqual({
    status: 400,
    error: '취소된 초대 코드예요.',
  });

  const now = Date.now();
  const expiring = await createInvite(server.store, owner.userId, group);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 24 * 60 * 60 * 1000 + 1);
  try {
    expect(await refusal(stranger.headers, expiring.token)).toEqual({
      status: 400,
      error: '만료된 초대 코드예요.',
    });
  } finally {
    clock.mockRestore();
  }
});

it('lists only the callers own open invites, by id and expiry, never the code', async () => {
  const owner = await register('pending-owner@example.test');
  const member = await register('pending-member@example.test');
  const outsider = await register('pending-outsider@example.test');
  const group = ledgerIdSchema.parse((await listLedgers(server.store, owner.userId))[0].id);
  await joinLedger(
    server.store,
    member.userId,
    (await createInvite(server.store, owner.userId, group)).token,
  );
  const url = `/api/groups/${group}/invites`;
  const list = (headers: typeof owner.headers) => server.app.inject({ url, headers });

  const kept = await createInvite(server.store, owner.userId, group);
  const revoked = await createInvite(server.store, owner.userId, group);
  await createInvite(server.store, member.userId, group);
  await server.app.inject({
    method: 'POST',
    url: `${url}/revoke`,
    headers: owner.headers,
    payload: { inviteId: revoked.id },
  });

  const listed = await list(owner.headers);
  expect(listed.statusCode).toBe(200);
  expect(listed.json()).toEqual([{ id: kept.id, expiresAt: kept.expiresAt }]);
  expect(listed.body).not.toContain(kept.token);
  expect((await list(member.headers)).json()).toHaveLength(1);
  expect((await list(outsider.headers)).statusCode).toBe(404);

  const revokedByOther = await server.app.inject({
    method: 'POST',
    url: `${url}/revoke`,
    headers: member.headers,
    payload: { inviteId: kept.id },
  });
  expect(revokedByOther.statusCode).toBe(404);
  expect((await list(owner.headers)).json()).toHaveLength(1);
});

it('still cancels by code for apps from before invite ids, only for the creator', async () => {
  const owner = await register('legacy-owner@example.test');
  const member = await register('legacy-member@example.test');
  const group = ledgerIdSchema.parse((await listLedgers(server.store, owner.userId))[0].id);
  await joinLedger(
    server.store,
    member.userId,
    (await createInvite(server.store, owner.userId, group)).token,
  );
  const invite = await createInvite(server.store, owner.userId, group);
  const cancelByCode = (headers: typeof owner.headers) =>
    server.app.inject({
      method: 'POST',
      url: `/api/groups/${group}/invites/revoke`,
      headers,
      payload: { token: invite.token },
    });

  expect((await cancelByCode(member.headers)).statusCode).toBe(404);
  expect((await cancelByCode(owner.headers)).statusCode).toBe(200);
  expect(
    (
      await server.app.inject({ url: `/api/groups/${group}/invites`, headers: owner.headers })
    ).json(),
  ).toEqual([]);
});

it('enforces category write CSRF, group scope and revision conflicts at the HTTP boundary', async () => {
  const a = await register('category-owner@example.test'),
    b = await register('category-member@example.test'),
    c = await register('category-outsider@example.test');

  const group = ledgerIdSchema.parse((await listLedgers(server.store, a.userId))[0].id),
    foreign = ledgerIdSchema.parse((await listLedgers(server.store, c.userId))[0].id);

  await joinLedger(
    server.store,
    b.userId,
    (await createInvite(server.store, a.userId, group)).token,
  );

  const url = `/api/groups/${group}/categories`,
    payload = { name: '아이 간식', baseCategory: '식비' };

  expect(
    (
      await server.app.inject({
        method: 'POST',
        url,
        headers: { origin, cookie: a.headers.cookie },
        payload,
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (await server.app.inject({ method: 'POST', url, headers: c.headers, payload })).statusCode,
  ).toBe(404);

  const created = await server.app.inject({ method: 'POST', url, headers: a.headers, payload });
  expect(created.statusCode).toBe(200);

  const category = created.json(),
    edit = { name: '학교 간식', archived: false, revision: 1 };

  expect(
    (
      await server.app.inject({
        method: 'PUT',
        url: `/api/groups/${foreign}/categories/${category.id}`,
        headers: c.headers,
        payload: edit,
      })
    ).statusCode,
  ).toBe(404);
  expect(
    (
      await server.app.inject({
        method: 'PUT',
        url: `${url}/${category.id}`,
        headers: a.headers,
        payload: { ...edit, baseCategory: '쇼핑' },
      })
    ).statusCode,
  ).toBe(400);

  const changed = await server.app.inject({
    method: 'PUT',
    url: `${url}/${category.id}`,
    headers: b.headers,
    payload: edit,
  });
  expect(changed.statusCode).toBe(200);
  expect(changed.json()).toMatchObject({ id: category.id, name: '학교 간식', revision: 2 });

  expect(
    (
      await server.app.inject({
        method: 'PUT',
        url: `${url}/${category.id}`,
        headers: a.headers,
        payload: { ...edit, name: '늦은 수정' },
      })
    ).statusCode,
  ).toBe(409);

  const rows = await server.app.inject({ url, headers: a.headers });
  expect(rows.json()).toEqual([changed.json()]);
});

it('keys rate limits by the forwarded client only behind a trusted proxy', async () => {
  type ProxyHop = { remoteAddress: string; forwardedFor: string };

  async function recoveryStatuses(
    app: Awaited<ReturnType<typeof createApp>>['app'],
    hops: readonly ProxyHop[],
  ) {
    const statuses: number[] = [];

    for (const hop of hops) {
      const response = await app.inject({
        method: 'POST',
        url: recoveryRequestPath,
        remoteAddress: hop.remoteAddress,
        headers: { origin, 'x-forwarded-for': hop.forwardedFor },
        payload: {},
      });

      statuses.push(response.statusCode);
    }

    return statuses;
  }

  const viaCaddy = (client: string, attempts: number) =>
    Array.from({ length: attempts }, () => ({ remoteAddress: '127.0.0.1', forwardedFor: client }));
  const proxied = await createApp({ store: await openTestStore(), trustProxy: '127.0.0.1' });

  try {
    expect((await recoveryStatuses(proxied.app, viaCaddy('203.0.113.1', 4))).at(-1)).toBe(429);
    expect(await recoveryStatuses(proxied.app, viaCaddy('203.0.113.2', 1))).not.toContain(429);

    // A direct, untrusted peer cannot pick its own bucket by rotating X-Forwarded-For.
    const spoofedDirect = ['198.18.0.1', '198.18.0.2', '198.18.0.3', '198.18.0.4'].map(
      forwardedFor => ({ remoteAddress: '198.51.100.7', forwardedFor }),
    );
    expect((await recoveryStatuses(proxied.app, spoofedDirect)).at(-1)).toBe(429);

    // Through Caddy, only the right-most entry (the address Caddy saw) counts; client-supplied entries do not.
    const spoofedChain = ['198.18.1.1', '198.18.1.2', '198.18.1.3', '198.18.1.4'].map(spoofed => ({
      remoteAddress: '127.0.0.1',
      forwardedFor: `${spoofed}, 203.0.113.9`,
    }));
    expect((await recoveryStatuses(proxied.app, spoofedChain)).at(-1)).toBe(429);
  } finally {
    await proxied.app.close();
    await proxied.store.close();
  }

  // Behind the Google load balancer: the peer is a Google front end and the LB appends
  // "<client>, <forwarding-rule IP>"; infra trusts both front-end ranges and that one IP.
  const loadBalancerIp = '34.120.0.10';
  const behindLoadBalancer = await createApp({
    store: await openTestStore(),
    trustProxy: `127.0.0.1,35.191.0.0/16,130.211.0.0/22,${loadBalancerIp}`,
  });
  const viaLoadBalancer = (forwardedFor: string) => ({
    remoteAddress: '35.191.7.20',
    forwardedFor: `${forwardedFor}, ${loadBalancerIp}`,
  });

  try {
    expect(behindLoadBalancer.app.server.keepAliveTimeout).toBeGreaterThan(600_000);

    const sameClient = Array.from({ length: 4 }, () => viaLoadBalancer('203.0.113.21'));
    expect((await recoveryStatuses(behindLoadBalancer.app, sameClient)).at(-1)).toBe(429);
    expect(
      await recoveryStatuses(behindLoadBalancer.app, [viaLoadBalancer('203.0.113.22')]),
    ).not.toContain(429);

    // Client-supplied entries, even one naming the LB itself, sit left of the address the LB saw.
    const spoofedChain = ['198.18.2.1', '198.18.2.2', '198.18.2.3', '198.18.2.4'].map(spoofed =>
      viaLoadBalancer(`${spoofed}, ${loadBalancerIp}, 203.0.113.23`),
    );
    expect((await recoveryStatuses(behindLoadBalancer.app, spoofedChain)).at(-1)).toBe(429);
    expect(
      await recoveryStatuses(behindLoadBalancer.app, [viaLoadBalancer('203.0.113.24')]),
    ).not.toContain(429);

    // A peer outside the front-end ranges (another VM in the VPC) is the client itself.
    const spoofedInternal = ['198.18.3.1', '198.18.3.2', '198.18.3.3', '198.18.3.4'].map(
      forwardedFor => ({
        remoteAddress: '10.10.0.9',
        forwardedFor: `${forwardedFor}, ${loadBalancerIp}`,
      }),
    );
    expect((await recoveryStatuses(behindLoadBalancer.app, spoofedInternal)).at(-1)).toBe(429);
  } finally {
    await behindLoadBalancer.app.close();
    await behindLoadBalancer.store.close();
  }

  expect((await recoveryStatuses(server.app, viaCaddy('203.0.113.1', 4))).at(-1)).toBe(429);
  expect(await recoveryStatuses(server.app, viaCaddy('203.0.113.2', 1))).toEqual([429]);
});

async function productionTrustedProxies(loadBalancerIp: string): Promise<string> {
  const locals = await readFile('infra/locals.tf', 'utf8');
  const ranges = /google_front_end_ranges\s*=\s*\[([^\]]*)\]/.exec(locals)?.[1];
  if (!ranges) throw new Error('infra/locals.tf no longer lists google_front_end_ranges');
  return [...Array.from(ranges.matchAll(/"([^"]+)"/g), match => match[1]), loadBalancerIp].join(
    ',',
  );
}

it('budgets unauthenticated traffic per real client behind the production load balancer', async () => {
  const loadBalancerIp = '34.120.0.10';
  const behindLoadBalancer = await createApp({
    store: await openTestStore(),
    trustProxy: await productionTrustedProxies(loadBalancerIp),
  });
  const health = (forwardedFor: string) =>
    behindLoadBalancer.app.inject({
      url: '/api/health',
      remoteAddress: '130.211.0.7',
      headers: { 'x-forwarded-for': `${forwardedFor}, ${loadBalancerIp}` },
    });

  try {
    const statuses: number[] = [];

    // Every request claims a new address of its own; the LB-appended address is the same client.
    for (let i = 0; i < 181; i++)
      statuses.push(
        (await health(`198.18.${Math.floor(i / 256)}.${i % 256}, 203.0.113.31`)).statusCode,
      );

    expect(statuses.slice(0, 180).every(status => status === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    expect((await health('203.0.113.32')).statusCode).toBe(200);
  } finally {
    await behindLoadBalancer.app.close();
    await behindLoadBalancer.store.close();
  }
});

/** Rewrites one field in every stored transaction payload, in SQL both ledger dialects accept. */
async function overwriteStoredTransactionField(field: string, replacement: string) {
  const rows = await server.store.db.prepare('SELECT id,payload FROM transactions').all();
  for (const row of rows) {
    const payload = { ...JSON.parse(String(row.payload)), [field]: replacement };
    await server.store.db
      .prepare('UPDATE transactions SET payload=? WHERE id=?')
      .run(JSON.stringify(payload), row.id);
  }
}

it('answers a stored ledger row that no longer matches its schema with a server error, not a field error', async () => {
  const owner = await register('stored-row@example.test');
  const ledgerId = (await listLedgers(server.store, owner.userId))[0].id;
  const url = `/api/groups/${ledgerId}/transactions`;
  const payload = {
    transactions: [
      {
        clientId: '00000000-0000-4000-8000-000000000001',
        merchant: '합성가게',
        issuer: '삼성',
        amount: 5000,
        currency: 'KRW',
        date: '2026-09-08',
        time: '12:00',
        kind: 'purchase',
        installments: 1,
        category: '카페',
        classification: 'suggested',
        source: 'paste',
        sourceKey: null,
        refundOf: null,
      },
    ],
  };
  expect(
    (await server.app.inject({ method: 'POST', url, headers: owner.headers, payload })).statusCode,
  ).toBe(200);
  await overwriteStoredTransactionField('amount', '5000원');
  await server.store.db
    .prepare('INSERT INTO rules VALUES(?,?,?,?)')
    .run('00000000-0000-4000-8000-000000000002', ledgerId, owner.userId, '{"merchantContains":1}');

  for (const path of ['transactions', 'rules']) {
    const response = await server.app.inject({
      method: 'GET',
      url: `/api/groups/${ledgerId}/${path}`,
      headers: owner.headers,
    });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: '요청을 처리하지 못했습니다.' });
  }
});

it('answers a non-member deleting a rule with 404 before it looks at the rule id', async () => {
  const owner = await register('rule-owner@example.test');
  const outsider = await register('rule-outsider@example.test');
  const ledgerId = (await listLedgers(server.store, owner.userId))[0].id;

  for (const ruleId of ['not-a-uuid', '00000000-0000-4000-8000-000000000003']) {
    const response = await server.app.inject({
      method: 'DELETE',
      url: `/api/groups/${ledgerId}/rules/${ruleId}`,
      headers: outsider.headers,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: '가계부를 찾을 수 없습니다.' });
  }
});

/** An owner's transaction the joined member consumed, so the member's departure rewrites it. */
async function memberConsumedOwnerTransaction(emailPrefix: string) {
  const owner = await register(`${emailPrefix}-owner@example.test`);
  const member = await register(`${emailPrefix}-member@example.test`);
  const ledgerId = ledgerIdSchema.parse((await listLedgers(server.store, owner.userId))[0].id);
  const { token } = await createInvite(server.store, owner.userId, ledgerId);
  await server.app.inject({
    method: 'POST',
    url: '/api/invites/join',
    headers: member.headers,
    payload: { token },
  });
  await importTransactions(server.store, {
    accountId: owner.userId,
    ledgerId,
    transactions: [
      {
        clientId: '00000000-0000-4000-8000-000000000004',
        merchant: '합성가게',
        issuer: '삼성',
        amount: 5000,
        currency: 'KRW',
        date: '2026-09-08',
        time: '12:00',
        kind: 'purchase',
        installments: 1,
        category: '카페',
        classification: 'suggested',
        source: 'paste',
        sourceKey: null,
        refundOf: null,
        consumerId: member.userId,
      },
    ],
  });
  return { owner, member, ledgerId };
}

async function leaveAndReadTransaction(
  member: { headers: Record<string, string> },
  ledgerId: string,
) {
  const response = await server.app.inject({
    method: 'POST',
    url: `/api/groups/${ledgerId}/leave`,
    headers: member.headers,
  });
  const row = await server.store.db.prepare('SELECT payload,revision FROM transactions').get();
  return {
    statusCode: response.statusCode,
    payload: JSON.parse(String(row?.payload)),
    revision: row?.revision,
  };
}

it("lets a member leave even when another member's stored transaction no longer matches its schema, clearing them from it", async () => {
  const { owner, member, ledgerId } = await memberConsumedOwnerTransaction('departure');
  await overwriteStoredTransactionField('amount', '5000원');

  const departure = await leaveAndReadTransaction(member, ledgerId);

  expect(departure.statusCode).toBe(200);
  expect(await listLedgerMembers(server.store, owner.userId, ledgerId)).toHaveLength(1);
  expect(departure.payload).toMatchObject({ amount: '5000원', consumerId: null });
  expect(departure.revision).toBe(2);
});

it('lists transactions and rules stored under ids that are not uuids', async () => {
  const { owner, ledgerId } = await memberConsumedOwnerTransaction('legacy-read');
  await addRule(server.store, {
    accountId: owner.userId,
    ledgerId,
    rule: {
      merchantContains: '카페',
      maxAmount: null,
      startHour: null,
      endHour: null,
      category: '카페',
    },
  });
  await server.store.db.prepare("UPDATE transactions SET id='legacy-transaction'").run();
  await server.store.db.prepare("UPDATE rules SET id='legacy-rule'").run();

  const transactions = await server.app.inject({
    method: 'GET',
    url: `/api/groups/${ledgerId}/transactions`,
    headers: owner.headers,
  });
  const rules = await server.app.inject({
    method: 'GET',
    url: `/api/groups/${ledgerId}/rules`,
    headers: owner.headers,
  });

  expect(transactions.statusCode).toBe(200);
  expect(JSON.stringify(transactions.json())).toContain('legacy-transaction');
  expect(rules.statusCode).toBe(200);
  expect(JSON.stringify(rules.json())).toContain('legacy-rule');
});

it("lets a member leave when another member's transaction id is not a uuid", async () => {
  const { owner, member, ledgerId } = await memberConsumedOwnerTransaction('legacy-row');
  await server.store.db.prepare("UPDATE transactions SET id='legacy-row'").run();

  const departure = await leaveAndReadTransaction(member, ledgerId);

  expect(departure.statusCode).toBe(200);
  expect(await listLedgerMembers(server.store, owner.userId, ledgerId)).toHaveLength(1);
  expect(departure.payload).toMatchObject({ consumerId: null });
  expect(departure.revision).toBe(2);
});

it('lets a member leave when a remaining person field on the transaction is not an account id', async () => {
  const { owner, member, ledgerId } = await memberConsumedOwnerTransaction('legacy-person');
  await overwriteStoredTransactionField('payerId', 'legacy-person');

  const departure = await leaveAndReadTransaction(member, ledgerId);

  expect(departure.statusCode).toBe(200);
  expect(await listLedgerMembers(server.store, owner.userId, ledgerId)).toHaveLength(1);
  expect(departure.payload).toMatchObject({ payerId: 'legacy-person', consumerId: null });
  expect(departure.revision).toBe(2);
});
