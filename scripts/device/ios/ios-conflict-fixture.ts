import { createServer, request as forwardRequest } from 'node:http';
import { syntheticAccountPassword } from './seeded-session';

export const conflictAccountEmail = 'ios-conflict@example.test';

// Test-only coordinator: every remote change goes through authenticated public API.
export async function startIOSConflictFixture(
  upstream: string,
  mode: 'confirm' | 'people' = 'confirm',
) {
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
    name: 'iOS Conflict Tester',
    email: conflictAccountEmail,
    password: syntheticAccountPassword,
  });
  const headers = { cookie: registration.cookie!, 'x-csrf-token': registration.data.csrf };

  const me = (await call('/me', 'GET', undefined, headers)).data,
    group = me.groups[0].id,
    owner = me.user.id;

  const base = {
    issuer: '삼성',
    amount: 9000,
    currency: 'KRW',
    date: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date()),
    time: '12:30',
    kind: 'purchase',
    installments: 1,
    category: '카페',
    classification: 'suggested',
    source: 'paste',
    sourceKey: null,
    refundOf: null,
    payerId: null,
    consumerId: null,
    groupCategoryId: null,
  };

  await call(
    `/groups/${group}/transactions`,
    'POST',
    {
      transactions: [
        { ...base, clientId: crypto.randomUUID(), merchant: 'IOS CONFLICT CAFE' },
        { ...base, clientId: crypto.randomUUID(), merchant: 'IOS OTHER CAFE', amount: 3000 },
      ],
    },
    headers,
  );

  const rows = (await call(`/groups/${group}/transactions`, 'GET', undefined, headers)).data;
  const original = rows.find((r: any) => r.merchant === 'IOS CONFLICT CAFE');

  await call(
    `/groups/${group}/transactions`,
    'POST',
    {
      transactions: [
        {
          ...base,
          clientId: crypto.randomUUID(),
          merchant: 'IOS LINKED REFUND',
          kind: 'refund',
          amount: 1000,
          refundOf: original.id,
        },
      ],
    },
    headers,
  );

  let remoteWrites = 0;

  const appStatuses: number[] = [],
    errors: string[] = [];

  const route = `/api/groups/${group}/transactions/${original.id}${mode === 'people' ? '/people' : ''}`;
  const appMethod = mode === 'people' ? 'PUT' : 'PATCH';

  const proxy = createServer(async (incoming, outgoing) => {
    try {
      if (incoming.method === appMethod && incoming.url === route && remoteWrites < 2) {
        await call(
          `/groups/${group}/transactions/${original.id}/people`,
          'PUT',
          {
            revision: remoteWrites + 1,
            payerId: remoteWrites === 1 ? owner : null,
            consumerId: owner,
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
      mode,
      ownerId: owner,
      groupId: group,
      transactionId: original.id,
      remoteWrites,
      appStatuses,
      errors,
      provenance:
        'Synthetic transactions and two remote people updates through real authenticated API; app mutation responses forwarded unchanged',
    }),
    close: () => {
      proxy.closeAllConnections();
      proxy.close();
    },
  };
}
