import { it, expect } from 'vitest';
import { createApp } from '../../server/app';
import { openTestStore } from './test-store';

for (const change of ['logout', 'delete', 'expire'] as const) {
  it(`rejects an account read when ${change} happens after middleware authentication`, async () => {
    const { app, store } = await createApp({ store: await openTestStore() });

    let entered!: () => void;
    let release!: () => void;

    const started = new Promise<void>(resolve => {
      entered = resolve;
    });
    const barrier = new Promise<void>(resolve => {
      release = resolve;
    });

    app.addHook('preHandler', async req => {
      if (req.url === '/api/me') {
        entered();
        await barrier;
      }
    });

    try {
      const origin = 'http://127.0.0.1:5173',
        password = 'test-password-123!';

      const registration = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin },
        payload: { name: '조회 경합', email: 'read-race@example.test', password },
      });

      expect(registration.statusCode).toBe(200);

      const headers = {
        origin,
        cookie: registration.cookies.map(c => `${c.name}=${c.value}`).join('; '),
        'x-csrf-token': registration.json().csrf,
      };

      const pending = app.inject({ url: '/api/me', headers }).then(response => response);
      await started;

      try {
        if (change === 'expire')
          await store.db.prepare('UPDATE sessions SET expires=?').run(Date.now() - 1);
        else {
          const response = await app.inject({
            method: 'POST',
            url: change === 'logout' ? '/api/auth/logout' : '/api/account/delete',
            headers,
            ...(change === 'delete'
              ? { payload: { currentPassword: password, confirmation: '계정과 데이터 삭제' } }
              : {}),
          });

          expect(response.statusCode).toBe(200);
        }
      } finally {
        release();
      }

      const response = await pending;
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({ error: '로그인이 만료되었습니다. 다시 로그인하세요.' });
    } finally {
      release();
      await app.close();
      await store.close();
    }
  });
}
