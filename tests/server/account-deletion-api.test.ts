import { beforeEach, afterEach, it, expect } from 'vitest';
import { createApp } from '../../server/app';
import { randomUUID } from 'node:crypto';
import { openTestStore } from './test-store';
import { createInvite, joinLedger, listLedgers } from '../../server/groups/service';

let server: Awaited<ReturnType<typeof createApp>>;

const origin = 'http://127.0.0.1:5173',
  password = 'test-password-123!';

beforeEach(async () => {
  server = await createApp({ store: await openTestStore() });
});

afterEach(async () => {
  await server.app.close();
  await server.store.close();
});

const headers = (response: any) => ({
  origin,
  cookie: response.cookies.map((c: any) => `${c.name}=${c.value}`).join('; '),
  'x-csrf-token': response.json().csrf,
});

const register = (email: string) =>
  server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '시험', email, password },
  });

const login = (email: string) =>
  server.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { origin },
    payload: { email, password },
  });

const body = { currentPassword: password, confirmation: '계정과 데이터 삭제' };

const remove = (h: Record<string, string>, payload: object = body) =>
  server.app.inject({ method: 'POST', url: '/api/account/delete', headers: h, payload });

const me = (h: Record<string, string>) => server.app.inject({ url: '/api/me', headers: h });

it('deletes only the authenticated account and invalidates all its sessions and old credentials', async () => {
  const a = await register('delete@example.test'),
    second = await login('delete@example.test'),
    b = await register('family@example.test');

  const deleted = await remove(headers(a));

  expect(deleted.statusCode).toBe(200);
  expect(deleted.json()).toEqual({ ok: true, deletedTransactions: 0 });

  expect(deleted.cookies.find(c => c.name === 'speely_session')?.value).toBe('');
  for (const session of [a, second]) expect((await me(headers(session))).statusCode).toBe(401);
  expect((await login('delete@example.test')).statusCode).toBe(401);
  expect((await me(headers(b))).statusCode).toBe(200);
  expect((await remove(headers(a))).statusCode).toBe(401);
  expect(await server.store.db.prepare('SELECT id FROM users').all()).toEqual([
    { id: b.json().user.id },
  ]);
});

it('rejects wrong password, absent CSRF, identity injection and absent confirmation before deletion', async () => {
  const a = await register('deny-delete@example.test');
  expect(
    (await remove(headers(a), { ...body, currentPassword: 'incorrect-password' })).statusCode,
  ).toBe(400);
  expect((await remove({ ...headers(a), 'x-csrf-token': '' })).statusCode).toBe(403);
  expect((await remove(headers(a), { ...body, userId: 'another-user' })).statusCode).toBe(400);
  expect((await remove(headers(a), { currentPassword: password })).statusCode).toBe(400);
  expect((await remove({ ...headers(a), origin: 'https://untrusted.example' })).statusCode).toBe(
    403,
  );
  expect((await me(headers(a))).statusCode).toBe(200);
  expect((await remove({ origin })).statusCode).toBe(401);
});

it('scopes the impact to the current account and requires a real chosen successor', async () => {
  const a = await register('owner-delete@example.test'),
    b = await register('member-delete@example.test');

  const user = a.json().user.id,
    other = b.json().user.id,
    group = String((await listLedgers(server.store, user))[0].id);

  await joinLedger(server.store, other, (await createInvite(server.store, user, group)).token);
  const impact = await server.app.inject({
    url: `/api/account/deletion-impact?userId=${other}`,
    headers: headers(a),
  });

  expect(impact.statusCode).toBe(200);
  expect(impact.headers['cache-control']).toBe('no-store');

  expect(impact.json().groups).toEqual([
    { id: group, name: '나의 가계부', successors: [{ id: other, name: '시험' }] },
  ]);
  expect((await server.app.inject({ url: '/api/account/deletion-impact' })).statusCode).toBe(401);
  expect((await remove(headers(a))).statusCode).toBe(409);
  expect((await remove(headers(a), { ...body, successors: { [group]: other } })).statusCode).toBe(
    200,
  );
  expect((await listLedgers(server.store, other)).find(g => g.id === group)?.ownerId).toBe(other);
});

it('does not delete an account after logout during password verification', async () => {
  const a = await register('logout-delete@example.test');
  const [deleted, logout] = await Promise.all([
    remove(headers(a)),
    server.app.inject({ method: 'POST', url: '/api/auth/logout', headers: headers(a) }),
  ]);

  expect(logout.statusCode).toBe(200);
  expect(deleted.statusCode).toBe(401);

  expect((await login('logout-delete@example.test')).statusCode).toBe(200);
});

it('allows only one concurrent deletion and never resurrects a racing login', async () => {
  const a = await register('race-delete@example.test');
  const [first, second, loggingIn] = await Promise.all([
    remove(headers(a)),
    remove(headers(a)),
    login('race-delete@example.test'),
  ]);
  expect([first, second].filter(r => r.statusCode === 200)).toHaveLength(1);
  expect(
    [first, second]
      .filter(r => r.statusCode !== 200)
      .every(r => [400, 401, 409].includes(r.statusCode)),
  ).toBe(true);

  if (loggingIn.statusCode === 200) expect((await me(headers(loggingIn))).statusCode).toBe(401);
  else expect(loggingIn.statusCode).toBe(401);

  expect(await server.store.db.prepare('SELECT * FROM sessions').all()).toHaveLength(0);
});

it('recomputes shared totals from remaining authors and denies old imports after deletion', async () => {
  const a = await register('spending-delete@example.test'),
    b = await register('spending-remain@example.test');

  const group = String((await listLedgers(server.store, a.json().user.id))[0].id);
  await joinLedger(
    server.store,
    b.json().user.id,
    (await createInvite(server.store, a.json().user.id, group)).token,
  );

  const transaction = {
    clientId: randomUUID(),
    merchant: '합성 가게 A',
    issuer: '시험카드',
    amount: 9000,
    currency: 'KRW',
    date: '2026-09-09',
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '식비',
    classification: 'confirmed',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
  };

  const input = { transactions: [transaction], resolutions: [] };
  expect(
    (
      await server.app.inject({
        method: 'POST',
        url: `/api/groups/${group}/transactions`,
        headers: headers(a),
        payload: input,
      })
    ).statusCode,
  ).toBe(200);

  expect(
    (
      await server.app.inject({
        method: 'POST',
        url: `/api/groups/${group}/transactions`,
        headers: headers(b),
        payload: {
          transactions: [
            { ...transaction, clientId: randomUUID(), merchant: '합성 가게 B', amount: 5000 },
          ],
        },
      })
    ).statusCode,
  ).toBe(200);

  const query = () =>
    server.app.inject({
      method: 'POST',
      url: `/api/groups/${group}/query`,
      headers: headers(b),
      payload: { period: 'all', ownerId: null, category: null, merchant: null },
    });

  expect((await query()).json().summary.total).toBe(14000);
  expect(
    (await remove(headers(a), { ...body, successors: { [group]: b.json().user.id } })).statusCode,
  ).toBe(200);
  expect((await query()).json().summary.total).toBe(5000);
  expect(
    (
      await server.app.inject({
        method: 'POST',
        url: `/api/groups/${group}/transactions`,
        headers: headers(a),
        payload: input,
      })
    ).statusCode,
  ).toBe(401);
});
