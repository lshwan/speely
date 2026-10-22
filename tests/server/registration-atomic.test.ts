import { it, expect } from 'vitest';
import { createApp } from '../../server/app';
import type { SqlRow } from '../../db/database';

for (const failedTable of ['users', 'groups', 'members', 'sessions'])
  it(`rolls back registration after ${failedTable} storage failure and permits retry`, async () => {
    const { app, store } = await createApp();
    const headers = { origin: 'http://127.0.0.1:5173' };

    const signup = (email: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers,
        payload: { name: '가입 복구 시험', email, password: 'test-password-123!' },
      });

    try {
      const existing = await signup('existing@example.test');
      expect(existing.statusCode).toBe(200);

      const before: Record<string, SqlRow[]> = {};
      for (const table of ['users', 'groups', 'members', 'sessions'])
        before[table] = await store.db.prepare(`SELECT * FROM ${table}`).all();
      await store.db.exec(
        `CREATE TRIGGER registration_failure BEFORE INSERT ON ${failedTable} BEGIN SELECT RAISE(ABORT,'synthetic storage failure'); END`,
      );
      const failed = await signup('retry@example.test');

      expect(failed.statusCode).toBe(500);
      expect(failed.cookies).toHaveLength(0);

      for (const [table, rows] of Object.entries(before))
        expect(await store.db.prepare(`SELECT * FROM ${table}`).all()).toEqual(rows);

      await store.db.exec('DROP TRIGGER registration_failure');

      const retried = await signup('retry@example.test');
      expect(retried.statusCode).toBe(200);

      const cookie = retried.cookies.map(c => `${c.name}=${c.value}`).join('; ');
      const me = await app.inject({ url: '/api/me', headers: { cookie } });

      expect(me.statusCode).toBe(200);
      expect(me.json().groups).toHaveLength(1);

      expect(me.json().user.id).toBe(retried.json().user.id);
      expect(await store.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      await app.close();
      await store.close();
    }
  });

it('creates one account, ledger and session when the same email registers concurrently', async () => {
  const { app, store } = await createApp();

  try {
    const signup = () =>
      app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: 'http://127.0.0.1:5173' },
        payload: {
          name: '동시 가입 시험',
          email: 'concurrent@example.test',
          password: 'test-password-123!',
        },
      });

    const results = await Promise.all([signup(), signup()]);
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409]);
    expect(results.find(r => r.statusCode === 409)!.cookies).toHaveLength(0);

    for (const table of ['users', 'groups', 'members', 'sessions'])
      expect((await store.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get())?.n).toBe(1);

    expect(await store.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {
    await app.close();
    await store.close();
  }
});
