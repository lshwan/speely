import { afterEach, beforeEach, it, expect } from 'vitest';
import { createApp } from '../../server/app';
import { openTestStore } from './test-store';

let server: Awaited<ReturnType<typeof createApp>>;

const origin = 'http://127.0.0.1:5173';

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
    payload: { name: 'Path Tester', email: 'path@example.test', password: 'test-password-123!' },
  });

  expect(r.statusCode).toBe(200);

  return {
    cookie: r.cookies.map(c => `${c.name}=${c.value}`).join('; '),
    csrf: r.json().csrf,
    userId: r.json().user.id,
  };
}

for (const prefix of ['/%61pi', '/a%70i', '/ap%69']) {
  it(`${prefix} applies normal authentication to encoded API reads`, async () => {
    expect((await server.app.inject(`${prefix}/me`)).statusCode).toBe(401);

    const a = await register();
    const r = await server.app.inject({ url: `${prefix}/me`, headers: { cookie: a.cookie } });

    expect(r.statusCode).toBe(200);
    expect(r.json().user.id).toBe(a.userId);
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it(`${prefix} requires CSRF before logout and preserves the session on rejection`, async () => {
    const a = await register();
    const denied = await server.app.inject({
      method: 'POST',
      url: `${prefix}/auth/logout`,
      headers: { origin, cookie: a.cookie },
    });
    expect(denied.statusCode).toBe(403);
    expect(
      (await server.app.inject({ url: '/api/me', headers: { cookie: a.cookie } })).statusCode,
    ).toBe(200);
    const accepted = await server.app.inject({
      method: 'POST',
      url: `${prefix}/auth/logout`,
      headers: { origin, cookie: a.cookie, 'x-csrf-token': a.csrf },
    });
    expect(accepted.statusCode).toBe(200);
    expect(
      (await server.app.inject({ url: '/api/me', headers: { cookie: a.cookie } })).statusCode,
    ).toBe(401);
  });
}

it('keeps encoded public login and unknown API routes within their original boundaries', async () => {
  const a = await register();

  const login = await server.app.inject({
    method: 'POST',
    url: '/%61pi/auth/login',
    headers: { origin },
    payload: { email: 'path@example.test', password: 'test-password-123!' },
  });

  expect(login.statusCode).toBe(200);

  expect((await server.app.inject('/api/unknown-route')).statusCode).toBe(401);
  expect(
    (await server.app.inject({ url: '/api/unknown-route', headers: { cookie: a.cookie } }))
      .statusCode,
  ).toBe(404);
});
