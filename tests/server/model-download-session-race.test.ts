import { it, expect, vi } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store';
import { createApp } from '../../server/app';
import { registerModelDownloads } from '../../server/model/model-downloads';
import { openTestStore } from './test-store';

const gate = vi.hoisted(() => ({ path: '', entered: () => {}, wait: Promise.resolve() }));

vi.mock('node:fs/promises', async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');

  return {
    ...actual,
    stat: async (...args: Parameters<typeof actual.stat>) => {
      if (args[0] === gate.path) {
        gate.entered();
        await gate.wait;
      }

      return actual.stat(...args);
    },
  };
});

for (const scenario of [
  { credential: 'cookie', method: 'GET', change: 'logout' },
  { credential: 'ticket', method: 'GET', change: 'logout' },
  { credential: 'cookie', method: 'HEAD', change: 'expiry' },
  { credential: 'ticket', method: 'GET', change: 'deletion' },
] as const)
  it(`rechecks ${scenario.credential} ${scenario.method} after ${scenario.change} during file lookup`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'speely-download-race-'));

    const store = await openTestStore();
    const { app } = await createApp({ store });

    let release = () => {};
    let request: Promise<unknown> | undefined;

    try {
      const file = join(directory, 'hf_Qwen_Qwen3-0.6B.Q8_0.gguf');
      await writeFile(file, Buffer.alloc(128, 42));

      await registerModelDownloads(app, store, { root: directory, monthlyBytes: 1024 });

      const registered = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: 'http://localhost:5173' },
        payload: {
          name: 'Race Tester',
          email: 'race@example.test',
          password: 'test-password-123!',
        },
      });

      expect(registered.statusCode).toBe(200);
      const cookie = registered.cookies[0].name + '=' + registered.cookies[0].value;
      const auth = {
        cookie,
        origin: 'http://localhost:5173',
        'x-csrf-token': registered.json().csrf,
      };
      let headers: Record<string, string> = { cookie };

      if (scenario.credential === 'ticket') {
        const issued = await app.inject({
          method: 'POST',
          url: '/api/model-download-ticket',
          headers: auth,
        });
        expect(issued.statusCode).toBe(200);

        headers = { 'x-speely-download-token': issued.json().token };
      }

      const entered = new Promise<void>(resolve => {
        gate.entered = resolve;
      });

      gate.wait = new Promise<void>(resolve => {
        release = resolve;
      });
      gate.path = file;

      const response = app
        .inject({ method: scenario.method, url: '/models/extractor.gguf', headers })
        .then(value => value);
      request = response; // Start the injection before waiting for the I/O boundary.
      await entered;

      if (scenario.change === 'logout')
        expect(
          (await app.inject({ method: 'POST', url: '/api/auth/logout', headers: auth })).statusCode,
        ).toBe(200);
      else if (scenario.change === 'expiry')
        await store.db.prepare('UPDATE sessions SET expires=0').run();
      else
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/api/account/delete',
              headers: auth,
              payload: {
                currentPassword: 'test-password-123!',
                confirmation: '계정과 데이터 삭제',
              },
            })
          ).statusCode,
        ).toBe(200);

      release();
      const result = await response;
      expect(result.statusCode).toBe(401);
      expect(result.rawPayload.equals(Buffer.alloc(128, 42))).toBe(false);
      expect(await store.db.prepare('SELECT * FROM model_download_usage').all()).toHaveLength(0);
      expect(await store.db.prepare('SELECT * FROM model_download_user_usage').all()).toHaveLength(
        0,
      );
    } finally {
      release();
      gate.path = '';
      if (request) await request;
      await app.close();
      await store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

for (const change of ['logout', 'deletion'] as const)
  it(`refuses the charge when a ${change} commits between the session check and the charge`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'speely-download-charge-race-'));
    const store = await Store.openSqlite(':memory:');
    const { app } = await createApp({ store });

    try {
      await writeFile(join(directory, 'hf_Qwen_Qwen3-0.6B.Q8_0.gguf'), Buffer.alloc(128, 42));
      await registerModelDownloads(app, store, { root: directory, monthlyBytes: 1024 });

      const registered = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: 'http://localhost:5173' },
        payload: {
          name: 'Race Tester',
          email: 'race@example.test',
          password: 'test-password-123!',
        },
      });
      expect(registered.statusCode).toBe(200);
      const cookie = registered.cookies[0].name + '=' + registered.cookies[0].value;
      const auth = {
        cookie,
        origin: 'http://localhost:5173',
        'x-csrf-token': registered.json().csrf,
      };

      const revoke = () =>
        change === 'logout'
          ? app.inject({ method: 'POST', url: '/api/auth/logout', headers: auth })
          : app.inject({
              method: 'POST',
              url: '/api/account/delete',
              headers: auth,
              payload: {
                currentPassword: 'test-password-123!',
                confirmation: '계정과 데이터 삭제',
              },
            });
      const atomic = store.atomic.bind(store);
      let revoked: number | undefined;

      // The charge is the download's only transaction: the change commits just before it opens.
      vi.spyOn(store, 'atomic').mockImplementationOnce(async work => {
        revoked = (await revoke()).statusCode;
        return atomic(work);
      });

      const result = await app.inject({ url: '/models/extractor.gguf', headers: { cookie } });

      expect(revoked).toBe(200);
      expect(result.statusCode).toBe(401);
      expect(result.rawPayload.equals(Buffer.alloc(128, 42))).toBe(false);
      expect(await store.db.prepare('SELECT * FROM model_download_usage').all()).toHaveLength(0);
      expect(await store.db.prepare('SELECT * FROM model_download_user_usage').all()).toHaveLength(
        0,
      );
    } finally {
      vi.restoreAllMocks();
      await app.close();
      await store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
