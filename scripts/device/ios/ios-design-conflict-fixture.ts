import { template } from '../../../domain/templates';
import { createServer, request as forwardRequest } from 'node:http';
import { syntheticAccountPassword } from './seeded-session';

export const designConflictAccountEmail = 'ios-design-conflict@example.test';

// Test-only coordinator: every remote change goes through authenticated public API.
export async function startIOSDesignConflictFixture(upstream: string) {
  const call = async (
    path: string,
    method: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) => {
    const r = await fetch(upstream + '/api' + path, {
      method,
      headers: { origin: 'capacitor://localhost', 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });

    if (!r.ok) throw new Error(`Fixture API ${path}: ${r.status}`);
    return { data: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] };
  };

  const registration = await call('/auth/register', 'POST', {
    name: 'iOS Design Conflict Tester',
    email: designConflictAccountEmail,
    password: syntheticAccountPassword,
  });

  const headers = { cookie: registration.cookie!, 'x-csrf-token': registration.data.csrf };

  const me = (await call('/me', 'GET', undefined, headers)).data,
    group = me.groups[0].id,
    owner = me.user.id;

  const document = template('paper'),
    id = crypto.randomUUID();

  await call(`/groups/${group}/dashboards/${id}`, 'PUT', { revision: 0, document }, headers);

  let remoteWrites = 0;

  const appStatuses: number[] = [],
    errors: string[] = [];

  const route = `/api/groups/${group}/dashboards/${id}`,
    appMethod = 'PUT';

  const proxy = createServer(async (incoming, outgoing) => {
    try {
      if (incoming.method === appMethod && incoming.url === route && remoteWrites < 2) {
        await call(
          `/groups/${group}/dashboards/${id}`,
          'PUT',
          {
            revision: remoteWrites + 1,
            document: { ...document, theme: remoteWrites === 0 ? 'peach' : 'midnight' },
          },
          headers,
        );
        remoteWrites++;
      }

      const forward = forwardRequest(
        new URL(incoming.url ?? '/', upstream),
        { method: incoming.method, headers: { ...incoming.headers, host: new URL(upstream).host } },
        response => {
          if (incoming.method === appMethod && incoming.url === route)
            appStatuses.push(response.statusCode ?? 0);

          outgoing.writeHead(response.statusCode ?? 502, response.headers);
          response.pipe(outgoing);
        },
      );

      forward.on('error', error => {
        errors.push(String(error));
        outgoing.destroy();
      });

      incoming.pipe(forward);
    } catch (error) {
      errors.push(String(error));
      outgoing.writeHead(502);
      outgoing.end();
    }
  });

  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const address = proxy.address();
  if (!address || typeof address === 'string') throw Error('Proxy address missing');

  return {
    origin: `http://127.0.0.1:${address.port}`,
    evidence: () => ({
      ownerId: owner,
      groupId: group,
      documentId: id,
      document,
      remoteWrites,
      appStatuses,
      errors,
      provenance:
        'Synthetic personal dashboard and two remote design updates through real authenticated API; app mutation responses forwarded unchanged',
    }),
    close: () => {
      proxy.closeAllConnections();
      proxy.close();
    },
  };
}
