import { expect, test, vi } from 'vitest';

const mock = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock('../../app/api', async () =>
  (await import('../client/stubbed-api')).stubbedApi((...request) => mock.api(...request)),
);

import { usePatternConsent } from '../../app/account/usePatternConsent';
import { createApp } from '../../server/app';
import { readPatternConsent } from '../../server/account/service';
import { openTestStore } from './test-store';

type TestServer = Awaited<ReturnType<typeof createApp>>;

const origin = 'http://127.0.0.1:5173';

async function routeClientCallsToServer(
  server: TestServer,
): Promise<{ accountId: string; statuses: number[] }> {
  const registration = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '테스트', email: 'consent@example.test', password: 'test-password-123!' },
  });
  const cookie = registration.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
  const headers = {
    origin,
    cookie,
    'x-csrf-token': registration.json().csrf,
    'content-type': 'application/json',
  };
  const statuses: number[] = [];

  mock.api.mockImplementation(async (path: string, method: 'PUT', body?: unknown) => {
    const response = await server.app.inject({
      method,
      url: `/api${path}`,
      headers,
      payload: JSON.stringify(body),
    });
    statuses.push(response.statusCode);
    return response.json();
  });
  return { accountId: registration.json().user.id, statuses };
}

test('the server accepts the pattern consent the client sends, under the version it records', async () => {
  const server = await createApp({ store: await openTestStore() });
  try {
    const { accountId, statuses } = await routeClientCallsToServer(server);
    const choosePatternConsent = usePatternConsent();

    await choosePatternConsent(true);

    expect(statuses).toEqual([200]);
    expect(await readPatternConsent(server.store, accountId)).toMatchObject({ enabled: true });
  } finally {
    await server.app.close();
    await server.store.close();
  }
});
