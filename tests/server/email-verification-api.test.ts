import { it, expect, afterEach } from 'vitest';
import { createApp } from '../../server/app';
import { Store } from '../../server/store';
import { hash } from '../../server/hashing';
import type { VerificationMailDelivery } from '../../server/account/email-verification-api';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const origin = 'http://127.0.0.1:5173',
  password = 'original-password-123!';

async function fixture(delivery?: VerificationMailDelivery) {
  const store = await Store.openSqlite();
  const { app } = await createApp({ store, verificationMail: delivery });

  cleanups.push(async () => {
    await app.close();
    await store.close();
  });

  const signup = async (name: string) => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { origin },
      payload: { email: name + '@example.test', name, password },
    });

    expect(r.statusCode).toBe(200);

    return {
      user: r.json().user.id,
      headers: {
        origin,
        cookie: r.cookies.map(c => `${c.name}=${c.value}`).join('; '),
        'x-csrf-token': r.json().csrf,
      },
    };
  };

  return { app, store, signup };
}

it('reports unavailable without mail configuration and never claims a message was sent', async () => {
  const f = await fixture(),
    owner = await f.signup('owner');

  expect(
    (await f.app.inject({ url: '/api/account/email-verification', headers: owner.headers })).json(),
  ).toEqual({ available: false, verified: false });

  expect(
    (
      await f.app.inject({
        method: 'POST',
        url: '/api/account/email-verification/request',
        headers: owner.headers,
        payload: { currentPassword: password },
      })
    ).statusCode,
  ).toBe(503);

  expect(
    await f.store.db
      .prepare("SELECT 1 FROM sqlite_master WHERE name='email_verification_grants'")
      .get(),
  ).toBeUndefined();
});

it('uses the actual session and CSRF boundary, sends only to the account email and consumes only by explicit POST', async () => {
  const mail: Array<{ to: string; token: string; expiresAt: number }> = [];

  const f = await fixture({
      sendVerification: async m => {
        mail.push(m);
      },
    }),
    owner = await f.signup('owner'),
    other = await f.signup('other');

  const request = (headers: Record<string, string>, body: { currentPassword: string }) =>
    f.app.inject({
      method: 'POST',
      url: '/api/account/email-verification/request',
      headers,
      payload: body,
    });
  expect((await request({ origin }, { currentPassword: password })).statusCode).toBe(401);
  expect(
    (await request({ ...owner.headers, 'x-csrf-token': 'wrong' }, { currentPassword: password }))
      .statusCode,
  ).toBe(403);
  expect(
    (await request(owner.headers, { currentPassword: 'wrong-password-123!' })).statusCode,
  ).toBe(400);

  const sent = await request(owner.headers, { currentPassword: password });
  expect(sent.statusCode).toBe(200);
  expect(mail).toHaveLength(1);
  expect(mail[0].to).toBe('owner@example.test');
  expect(sent.body).not.toContain(mail[0].token);

  expect(
    (await f.app.inject({ url: '/api/account/email-verification/confirm', headers: owner.headers }))
      .statusCode,
  ).toBe(404);
  const confirm = (headers: Record<string, string>) =>
    f.app.inject({
      method: 'POST',
      url: '/api/account/email-verification/confirm',
      headers,
      payload: { token: mail[0].token },
    });

  expect((await confirm(other.headers)).statusCode).toBe(400);
  expect((await confirm(owner.headers)).statusCode).toBe(200);
  expect((await confirm(owner.headers)).statusCode).toBe(400);

  expect(
    (await f.app.inject({ url: '/api/account/email-verification', headers: owner.headers })).json(),
  ).toEqual({ available: true, verified: true });
});

it('redacts provider errors and retires a possibly sent failed link', async () => {
  let token = '';

  const f = await fixture({
      sendVerification: async m => {
        token = m.token;
        throw Error('secret-provider-' + m.token);
      },
    }),
    owner = await f.signup('owner');

  const r = await f.app.inject({
    method: 'POST',
    url: '/api/account/email-verification/request',
    headers: owner.headers,
    payload: { currentPassword: password },
  });

  expect(r.statusCode).toBe(503);
  expect(r.body).not.toContain(token);
  expect(r.body).not.toContain('secret-provider');
  expect(await f.store.db.prepare('SELECT * FROM email_verification_grants').all()).toEqual([]);
});

it('a failed older delivery does not erase the newer verification link', async () => {
  let rejectOld!: (reason: Error) => void;
  let started!: () => void;

  const began = new Promise<void>(r => {
    started = r;
  });

  let calls = 0,
    newToken = '';

  const f = await fixture({
      sendVerification: async m => {
        if (++calls === 1) {
          started();
          await new Promise<void>((_r, reject) => {
            rejectOld = reject;
          });
        } else newToken = m.token;
      },
    }),
    owner = await f.signup('owner');

  const send = () =>
    f.app.inject({
      method: 'POST',
      url: '/api/account/email-verification/request',
      headers: owner.headers,
      payload: { currentPassword: password },
    });

  const old = send();
  await began;
  expect((await send()).statusCode).toBe(200);
  rejectOld(Error('old failed'));
  expect((await old).statusCode).toBe(503);

  expect(
    (await f.store.db.prepare('SELECT token_hash FROM email_verification_grants').get())
      ?.token_hash,
  ).toBe(hash(newToken));

  expect(
    (
      await f.app.inject({
        method: 'POST',
        url: '/api/account/email-verification/confirm',
        headers: owner.headers,
        payload: { token: newToken },
      })
    ).statusCode,
  ).toBe(200);
});

it('times out a hanging provider, aborts it and retires its link', async () => {
  let token = '',
    signal: AbortSignal | undefined;

  const f = await fixture({
      sendVerification: async (m, options) => {
        token = m.token;
        signal = options.signal;
        await new Promise(() => {});
      },
    }),
    owner = await f.signup('owner');

  const response = await f.app.inject({
    method: 'POST',
    url: '/api/account/email-verification/request',
    headers: owner.headers,
    payload: { currentPassword: password },
  });

  expect(response.statusCode).toBe(503);
  expect(signal?.aborted).toBe(true);
  expect(token).toHaveLength(64);
  expect(response.body).not.toContain(token);
  expect(await f.store.db.prepare('SELECT * FROM email_verification_grants').all()).toEqual([]);
}, 15000);
