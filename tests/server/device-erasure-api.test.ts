import { it, expect, afterEach } from 'vitest';
import { randomBytes } from 'node:crypto';
import { createApp } from '../../server/app';
import { hash } from '../../server/hashing';
import { registerDeviceErasureKey } from '../../server/account/deletion-receipts';
import { foreignKeyViolations, injectStorageFailure, openTestStore } from './test-store';

const origin = 'http://127.0.0.1:5173',
  password = 'test-password-123!';

const servers: Awaited<ReturnType<typeof createApp>>[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.app.close();
    await server.store.close();
  }
});

async function fixture(barrier?: { entered: () => void; wait: Promise<void> }) {
  const server = await createApp({ store: await openTestStore() });
  servers.push(server);

  if (barrier)
    server.app.addHook('preHandler', async req => {
      if (req.url === '/api/account/device-erasure-key') {
        barrier.entered();
        await barrier.wait;
      }
    });

  const register = async () => {
    const r = await server.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { origin },
      payload: {
        name: '기기 확인',
        email: `${randomBytes(8).toString('hex')}@example.test`,
        password,
      },
    });

    return {
      id: r.json().user.id,
      headers: {
        origin,
        cookie: r.cookies.map(c => `${c.name}=${c.value}`).join('; '),
        'x-csrf-token': r.json().csrf,
      },
    };
  };

  const a = await register(),
    b = await register();

  const token = () => randomBytes(32).toString('hex');

  const link = (user: typeof a, receiptToken: string, ownerId = user.id) =>
    server.app.inject({
      method: 'POST',
      url: '/api/account/device-erasure-key',
      headers: user.headers,
      payload: { ownerId, receiptToken },
    });

  const check = (receiptToken: string) =>
    server.app.inject({
      method: 'POST',
      url: '/api/account/deletion-result',
      headers: { origin },
      payload: { receiptToken },
    });

  const remove = (receiptToken?: string) =>
    server.app.inject({
      method: 'POST',
      url: '/api/account/delete',
      headers: a.headers,
      payload: {
        currentPassword: password,
        confirmation: '계정과 데이터 삭제',
        ...(receiptToken ? { receiptToken } : {}),
      },
    });

  return { ...server, a, b, token, link, check, remove };
}

it('binds each capability to the authenticated owner and survives retry without reassigning across accounts', async () => {
  const f = await fixture(),
    key = f.token();

  expect((await f.link(f.a, key)).statusCode).toBe(200);
  expect((await f.link(f.a, key)).statusCode).toBe(200);

  expect((await f.link(f.b, key)).statusCode).toBe(409);
  expect((await f.link(f.b, f.token(), f.a.id)).statusCode).toBe(409);
  expect(await f.store.db.prepare('SELECT * FROM device_erasure_keys').all()).toEqual([
    { token_hash: hash(key), user_id: f.a.id },
  ]);

  expect(
    (
      await f.app.inject({
        method: 'POST',
        url: '/api/account/device-erasure-key',
        headers: { origin },
        payload: { ownerId: f.a.id, receiptToken: key },
      })
    ).statusCode,
  ).toBe(401);

  expect(
    (
      await f.app.inject({
        method: 'POST',
        url: '/api/account/device-erasure-key',
        headers: { origin, cookie: f.a.headers.cookie },
        payload: { ownerId: f.a.id, receiptToken: key },
      })
    ).statusCode,
  ).toBe(403);
});

it('publishes anonymous completion for all linked devices only on deletion, preserving another account', async () => {
  const f = await fixture(),
    one = f.token(),
    two = f.token(),
    peer = f.token();

  for (const key of [one, two]) expect((await f.link(f.a, key)).statusCode).toBe(200);
  expect((await f.link(f.b, peer)).statusCode).toBe(200);
  expect((await f.check(one)).json()).toEqual({ completed: false });
  // The explicit deletion token can equal a registered device token.
  expect((await f.remove(one)).statusCode).toBe(200);
  for (const key of [one, two]) expect((await f.check(key)).json()).toEqual({ completed: true });
  expect((await f.check(peer)).json()).toEqual({ completed: false });
  expect(await f.store.db.prepare('SELECT * FROM device_erasure_keys').all()).toEqual([
    { token_hash: hash(peer), user_id: f.b.id },
  ]);

  const receipts = await f.store.db.prepare('SELECT * FROM deletion_receipts').all();
  expect(receipts).toHaveLength(2);

  for (const row of receipts) expect(Object.keys(row).sort()).toEqual(['expires', 'token_hash']);

  expect(JSON.stringify(receipts)).not.toContain(f.a.id);
  expect(JSON.stringify(receipts)).not.toContain(one);

  expect((await f.link(f.b, one)).statusCode).toBe(409);
  expect(await foreignKeyViolations(f.store.db)).toEqual([]);
});

it('rolls back device completion together with a late failed account deletion', async () => {
  const f = await fixture(),
    key = f.token();

  await f.link(f.a, key);

  const removeFailure = await injectStorageFailure(f.store.db, {
    name: 'fail_device_delete',
    before: 'DELETE',
    table: 'users',
    message: 'injected device deletion failure',
  });
  expect((await f.remove()).statusCode).toBe(500);
  expect((await f.check(key)).json()).toEqual({ completed: false });
  expect((await f.store.db.prepare('SELECT COUNT(*) AS n FROM device_erasure_keys').get())?.n).toBe(
    1,
  );
  expect((await f.app.inject({ url: '/api/me', headers: f.a.headers })).statusCode).toBe(200);

  await removeFailure();
  expect((await f.remove()).statusCode).toBe(200);

  expect((await f.check(key)).json()).toEqual({ completed: true });
});

it('does not equate logout or an expired completion receipt with permission to erase', async () => {
  const f = await fixture(),
    key = f.token();

  await f.link(f.a, key);

  expect(
    (await f.app.inject({ method: 'POST', url: '/api/auth/logout', headers: f.a.headers }))
      .statusCode,
  ).toBe(200);
  expect((await f.check(key)).json()).toEqual({ completed: false });
  await f.store.db
    .prepare('INSERT INTO deletion_receipts VALUES(?,?)')
    .run(hash(key), Date.now() - 1);
  expect((await f.check(key)).json()).toEqual({ completed: false });
  expect((await f.store.db.prepare('SELECT COUNT(*) AS n FROM device_erasure_keys').get())?.n).toBe(
    1,
  );
  expect((await f.store.db.prepare('SELECT COUNT(*) AS n FROM deletion_receipts').get())?.n).toBe(
    0,
  );
});

it('bounds stored capabilities per account while allowing an idempotent retry at the limit', async () => {
  const f = await fixture(),
    first = f.token();

  await registerDeviceErasureKey(f.store, f.a.id, first);
  for (let i = 1; i < 100; i++) await registerDeviceErasureKey(f.store, f.a.id, f.token());
  await expect(registerDeviceErasureKey(f.store, f.a.id, f.token())).rejects.toThrow('한도');
  expect(await registerDeviceErasureKey(f.store, f.a.id, first)).toEqual({
    outcome: 'already_linked',
  });
  expect(await registerDeviceErasureKey(f.store, f.b.id, f.token())).toEqual({
    outcome: 'linked',
  });
  expect(
    (
      await f.store.db
        .prepare('SELECT COUNT(*) AS n FROM device_erasure_keys WHERE user_id=?')
        .get(f.a.id)
    )?.n,
  ).toBe(100);
});

it('rejects registration when its session is revoked after initial middleware authorization', async () => {
  let release!: () => void;
  let entered!: () => void;

  const wait = new Promise<void>(resolve => {
      release = resolve;
    }),
    started = new Promise<void>(resolve => {
      entered = resolve;
    });

  const f = await fixture({ entered, wait });
  const pending = f.link(f.a, f.token()).then(response => response);
  await started;

  try {
    expect(
      (await f.app.inject({ method: 'POST', url: '/api/auth/logout', headers: f.a.headers }))
        .statusCode,
    ).toBe(200);
  } finally {
    release();
  }

  expect((await pending).statusCode).toBe(401);
  expect((await f.store.db.prepare('SELECT COUNT(*) AS n FROM device_erasure_keys').get())?.n).toBe(
    0,
  );
});
