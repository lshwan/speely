// Real HTTP/SQLite shutdown ordering with a controlled Jev double.
// Connection: close isolates active request draining from idle keep-alive timeouts.
import { afterEach, it, expect, vi } from 'vitest';
import { createApp } from '../../server/app';
import { jevDouble } from './jev-double';
import { openTestStore } from './test-store';

function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => {
    release = resolve;
  });
  return { promise, release };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

it('drains an in-flight design check before closing the database', async () => {
  const entered = gate(),
    upstream = gate();

  let finished = false;
  vi.stubEnv('TYPESAFE_API_KEY', 'test-secret-never-in-client');

  const allow = jevDouble(name => (name === 'diaryDesign' ? 0.9 : 0.1));

  const { app, store } = await createApp({
    store: await openTestStore(),
    jevFetch: async (url, init) => {
      entered.release();
      await upstream.promise;
      finished = true;
      return allow(url, init);
    },
  });

  let closing: Promise<void> | undefined;

  try {
    const address = await app.listen({ port: 0, host: '127.0.0.1' }),
      origin = 'http://127.0.0.1:5173';

    const registered = await fetch(address + '/api/auth/register', {
      method: 'POST',
      headers: { connection: 'close', origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '종료 시험',
        email: 'shutdown@example.test',
        password: 'test-password-123!',
      }),
    });

    expect(registered.status).toBe(200);
    const auth = (await registered.json()) as { csrf: string };
    const cookie = registered.headers.getSetCookie()[0].split(';')[0];

    const me = (await (
      await fetch(address + '/api/me', { headers: { connection: 'close', cookie } })
    ).json()) as { groups: { id: string }[] };

    const response = fetch(address + `/api/groups/${me.groups[0].id}/design/guard`, {
      method: 'POST',
      headers: {
        connection: 'close',
        origin,
        cookie,
        'content-type': 'application/json',
        'x-csrf-token': auth.csrf,
      },
      body: JSON.stringify({ request: '복숭아 테마로 바꿔 줘' }),
    });

    const first = await Promise.race([
      entered.promise.then(() => ({ entered: true as const })),
      response.then(response => ({ entered: false as const, response })),
    ]);

    if (!first.entered) throw new Error(`Jev was not asked: HTTP ${first.response.status}`);

    let closed = false;
    closing = app.close().then(() => {
      closed = true;
    });

    await new Promise<void>(resolve => setImmediate(resolve));
    expect(closed).toBe(false);

    upstream.release();
    const received = await response;
    expect(received.status).toBe(200);
    expect(await received.json()).toMatchObject({ allowed: true });
    expect(finished).toBe(true);

    await closing;
    expect(closed).toBe(true);
    expect((await store.db.prepare('SELECT COUNT(*) AS n FROM users').get())?.n).toBe(1);
  } finally {
    upstream.release();
    await (closing ?? app.close());
    await store.close();
  }
});
