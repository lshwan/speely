// Test-only proxy. Preview is a readiness signal after native draft restoration;
// deletion itself uses a separate authenticated session against the real API.
import { createServer, request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { syntheticAccountPassword } from './seeded-session';

export async function startIOSRemoteErasureFixture(upstream: string, dbPath: string) {
  let started = false,
    completed = false,
    error: string | undefined;

  let keys: string[] = [];
  let ownerId: string | undefined;

  async function remove() {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    let email: string;

    try {
      const users = db.prepare('SELECT id,email FROM users').all();
      if (users.length !== 1) throw Error('Expected one synthetic native account');

      email = String(users[0].email);
      ownerId = String(users[0].id);

      if (!email.startsWith('ios-delete-') || !email.endsWith('@example.test'))
        throw Error('Unexpected account');
      keys = db
        .prepare('SELECT token_hash FROM device_erasure_keys WHERE user_id=?')
        .all(users[0].id)
        .map(row => String(row.token_hash));
      if (keys.length !== 1) throw Error('Native key registration missing');
    } finally {
      db.close();
    }

    const headers = { origin: 'capacitor://localhost', 'content-type': 'application/json' };
    const login = await fetch(upstream + '/api/auth/login', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, password: syntheticAccountPassword }),
    });
    if (login.status !== 200) throw Error(`Remote login ${login.status}`);

    const auth = await login.json();
    const cookie = login.headers
      .getSetCookie()
      .map(value => value.split(';')[0])
      .join('; ');

    const deleted = await fetch(upstream + '/api/account/delete', {
      method: 'POST',
      headers: { ...headers, cookie, 'x-csrf-token': auth.csrf },
      body: JSON.stringify({
        currentPassword: syntheticAccountPassword,
        confirmation: '계정과 데이터 삭제',
      }),
    });

    if (deleted.status !== 200) throw Error(`Remote deletion ${deleted.status}`);
    completed = true;
  }

  const proxy = createServer((incoming, outgoing) => {
    const forward = request(
      new URL(incoming.url ?? '/', upstream),
      { method: incoming.method, headers: { ...incoming.headers, host: new URL(upstream).host } },
      response => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(outgoing);

        if (
          !started &&
          incoming.method === 'GET' &&
          incoming.url === '/api/account/deletion-impact' &&
          response.statusCode === 200
        ) {
          started = true;

          response.on('end', () => {
            void remove().catch(cause => {
              error = String(cause);
            });
          });
        }
      },
    );

    forward.on('error', () => {
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end();
    });

    incoming.pipe(forward);
  });

  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const address = proxy.address();
  if (!address || typeof address === 'string') throw Error('Missing fixture address');

  return {
    origin: `http://127.0.0.1:${address.port}`,
    evidence: () => ({ started, completed, error, keys, ownerId }),
    close: () => {
      proxy.closeAllConnections();
      proxy.close();
    },
  };
}
