import { beforeEach, afterEach, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { createApp } from '../../server/app';
import { hash } from '../../server/hashing';
import { injectStorageFailure, openTestStore } from './test-store';

let server: Awaited<ReturnType<typeof createApp>>;

const origin = 'http://127.0.0.1:5173',
  password = 'test-password-123!';

const token = () => randomBytes(32).toString('hex');

beforeEach(async () => {
  server = await createApp({ store: await openTestStore() });
});

afterEach(async () => {
  await server.app.close();
  await server.store.close();
});

async function register() {
  const r = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '합성', email: `${token()}@example.test`, password },
  });

  return {
    id: r.json().user.id,
    headers: {
      origin,
      cookie: r.cookies.map(c => `${c.name}=${c.value}`).join('; '),
      'x-csrf-token': r.json().csrf,
    },
  };
}

const status = (receiptToken: string) =>
  server.app.inject({
    method: 'POST',
    url: '/api/account/deletion-result',
    headers: { origin },
    payload: { receiptToken },
  });

const remove = (
  headers: Record<string, string>,
  receiptToken: string,
  currentPassword = password,
) =>
  server.app.inject({
    method: 'POST',
    url: '/api/account/delete',
    headers,
    payload: { currentPassword, confirmation: '계정과 데이터 삭제', receiptToken },
  });

it('reports completion without a valid session and stores only a hashed capability and expiry', async () => {
  const a = await register(),
    receiptToken = token();

  expect((await status(receiptToken)).json()).toEqual({ completed: false });
  expect((await remove(a.headers, receiptToken)).statusCode).toBe(200);
  const result = await status(receiptToken);

  expect(result.statusCode).toBe(200);
  expect(result.json()).toEqual({ completed: true });
  expect(result.headers['cache-control']).toBe('no-store');

  const stored = await server.store.db.prepare('SELECT * FROM deletion_receipts').all();
  expect(stored).toEqual([{ token_hash: hash(receiptToken), expires: expect.any(Number) }]);

  expect(JSON.stringify(stored)).not.toContain(a.id);
  expect(JSON.stringify(stored)).not.toContain(receiptToken);

  expect((await status(token())).json()).toEqual({ completed: false });
  expect((await server.app.inject({ url: '/api/me', headers: a.headers })).statusCode).toBe(401);
});

it('never reports a deletion rejected by password verification', async () => {
  const a = await register(),
    receiptToken = token();

  expect((await remove(a.headers, receiptToken, 'incorrect-password')).statusCode).toBe(400);
  expect((await status(receiptToken)).json()).toEqual({ completed: false });
  expect(await server.store.db.prepare('SELECT 1 FROM users WHERE id=?').get(a.id)).toBeTruthy();
});

it('rolls the entire deletion back when its receipt cannot be committed', async () => {
  const a = await register(),
    receiptToken = token();

  await injectStorageFailure(server.store.db, {
    name: 'fail_receipt',
    before: 'INSERT',
    table: 'deletion_receipts',
    message: 'test failure',
  });
  expect((await remove(a.headers, receiptToken)).statusCode).toBe(500);
  expect((await status(receiptToken)).json()).toEqual({ completed: false });
  expect((await server.app.inject({ url: '/api/me', headers: a.headers })).statusCode).toBe(200);
});

it('requires the unpredictable capability and an allowed origin and suppresses expired receipts', async () => {
  const a = await register(),
    receiptToken = token();

  await remove(a.headers, receiptToken);

  expect(
    (
      await server.app.inject({
        method: 'POST',
        url: '/api/account/deletion-result',
        headers: { origin: 'https://untrusted.example' },
        payload: { receiptToken },
      })
    ).statusCode,
  ).toBe(403);

  expect((await status('short')).statusCode).toBe(400);

  expect(
    (
      await server.app.inject({
        method: 'POST',
        url: '/api/account/deletion-result',
        headers: { origin },
        payload: { receiptToken, userId: a.id },
      })
    ).statusCode,
  ).toBe(400);

  await server.store.db.prepare('UPDATE deletion_receipts SET expires=?').run(Date.now() - 1);
  expect((await status(receiptToken)).json()).toEqual({ completed: false });
  expect(await server.store.db.prepare('SELECT * FROM deletion_receipts').all()).toEqual([]);
});
