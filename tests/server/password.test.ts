import { beforeEach, afterEach, it, expect } from 'vitest';
import { createApp } from '../../server/app';
import { openTestStore } from './test-store';

let server: Awaited<ReturnType<typeof createApp>>;

const origin = 'http://127.0.0.1:5173',
  password = 'test-password-123!',
  next = 'new-password-456!';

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

const login = (email: string, pw = password) =>
  server.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { origin },
    payload: { email, password: pw },
  });

const me = (h: Record<string, string>) => server.app.inject({ url: '/api/me', headers: h });

it('changes only the authenticated password, rotates its current session and revokes all its previous sessions', async () => {
  const a = await register('password@example.test'),
    second = await login('password@example.test'),
    other = await register('other@example.test');

  const old = String(
    (await server.store.db.prepare('SELECT password FROM users WHERE id=?').get(a.json().user.id))!
      .password,
  );

  const changed = await server.app.inject({
    method: 'POST',
    url: '/api/auth/password',
    headers: headers(a),
    payload: { currentPassword: password, newPassword: next },
  });

  expect(changed.statusCode).toBe(200);
  expect(changed.json().csrf).not.toBe(a.json().csrf);
  expect(changed.cookies[0].value).not.toBe(a.cookies[0].value);

  expect((await me(headers(a))).statusCode).toBe(401);
  expect((await me(headers(second))).statusCode).toBe(401);
  expect((await me(headers(other))).statusCode).toBe(200);

  expect((await me(headers(changed))).json().user.id).toBe(a.json().user.id);

  const stored = String(
    (await server.store.db.prepare('SELECT password FROM users WHERE id=?').get(a.json().user.id))!
      .password,
  );
  expect(stored).not.toBe(old);
  expect(stored).not.toContain(next);

  expect((await login('password@example.test')).statusCode).toBe(401);
  expect((await login('password@example.test', next)).statusCode).toBe(200);

  expect(
    (
      await server.app.inject({
        method: 'PUT',
        url: '/api/consent',
        headers: headers(changed),
        payload: { enabled: false, version: 'patterns-v1' },
      })
    ).statusCode,
  ).toBe(200);
});

it('rejects wrong current password, missing CSRF and injected identity without changing credentials or sessions', async () => {
  const a = await register('reject@example.test'),
    before = await server.store.db.prepare('SELECT * FROM users').all();

  const change = (payload: object, h = headers(a)) =>
    server.app.inject({ method: 'POST', url: '/api/auth/password', headers: h, payload });
  expect(
    (await change({ currentPassword: 'incorrect-password', newPassword: next })).statusCode,
  ).toBe(400);
  expect(
    (
      await change(
        { currentPassword: password, newPassword: next },
        { ...headers(a), 'x-csrf-token': '' },
      )
    ).statusCode,
  ).toBe(403);
  expect(
    (await change({ currentPassword: password, newPassword: next, userId: 'another-user' }))
      .statusCode,
  ).toBe(400);
  expect((await change({ currentPassword: password, newPassword: password })).statusCode).toBe(400);
  expect((await change({ currentPassword: password, newPassword: 'short' })).statusCode).toBe(400);

  expect(await server.store.db.prepare('SELECT * FROM users').all()).toEqual(before);
  expect((await me(headers(a))).statusCode).toBe(200);
});

it('serializes competing password changes so only one new credential and session survives', async () => {
  const a = await register('race@example.test');
  const alternatives = [next, 'another-password-789!'];

  const responses = await Promise.all(
    alternatives.map(newPassword =>
      server.app.inject({
        method: 'POST',
        url: '/api/auth/password',
        headers: headers(a),
        payload: { currentPassword: password, newPassword },
      }),
    ),
  );

  expect(responses.filter(r => r.statusCode === 200)).toHaveLength(1);

  const winner = responses.findIndex(r => r.statusCode === 200);
  expect([400, 401, 409]).toContain(responses[1 - winner].statusCode);

  expect((await me(headers(a))).statusCode).toBe(401);
  expect((await me(headers(responses[winner]))).statusCode).toBe(200);

  expect(
    await server.store.db.prepare('SELECT * FROM sessions WHERE user_id=?').all(a.json().user.id),
  ).toHaveLength(1);
  expect((await login('race@example.test', alternatives[1 - winner])).statusCode).toBe(401);
  expect((await login('race@example.test', alternatives[winner])).statusCode).toBe(200);
});

it('does not leave an old-password login valid when it races a password change', async () => {
  const a = await register('login-race@example.test');

  const [loggingIn, changed] = await Promise.all([
    login('login-race@example.test'),
    server.app.inject({
      method: 'POST',
      url: '/api/auth/password',
      headers: headers(a),
      payload: { currentPassword: password, newPassword: next },
    }),
  ]);

  expect(changed.statusCode).toBe(200);

  if (loggingIn.statusCode === 200) expect((await me(headers(loggingIn))).statusCode).toBe(401);
  else expect(loggingIn.statusCode).toBe(401);

  expect((await me(headers(changed))).statusCode).toBe(200);
});

it('does not resurrect a session logged out while password hashing is in flight', async () => {
  const a = await register('logout-race@example.test');
  const before = (await server.store.db
    .prepare('SELECT password FROM users WHERE id=?')
    .get(a.json().user.id))!.password;

  const [changed, logout] = await Promise.all([
    server.app.inject({
      method: 'POST',
      url: '/api/auth/password',
      headers: headers(a),
      payload: { currentPassword: password, newPassword: next },
    }),
    server.app.inject({ method: 'POST', url: '/api/auth/logout', headers: headers(a) }),
  ]);

  expect(logout.statusCode).toBe(200);
  expect(changed.statusCode).toBe(401);

  expect(
    (await server.store.db.prepare('SELECT password FROM users WHERE id=?').get(a.json().user.id))!
      .password,
  ).toBe(before);
  expect(
    await server.store.db.prepare('SELECT * FROM sessions WHERE user_id=?').all(a.json().user.id),
  ).toHaveLength(0);
});
