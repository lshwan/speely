import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, request, type Server } from 'node:http';
import { once } from 'node:events';
import { afterEach, expect, it } from 'vitest';
import { startApiSwitchboard, type ApiSwitchboard } from '../../scripts/device/ios/api-switchboard';
import { writeSyntheticCardFile } from '../../scripts/device/ios/ios-file-fixture';
import { suiteCases } from '../../scripts/device/ios/ios-suite-cases';
import { startSeededSession, type SessionSeed } from '../../scripts/device/ios/seeded-session';
import { extractionInputs } from '../../domain/extraction/extraction-batch';

const running: { switchboard?: ApiSwitchboard; upstreams: Server[] } = { upstreams: [] };

afterEach(async () => {
  await running.switchboard?.close();
  running.switchboard = undefined;
  for (const upstream of running.upstreams.splice(0)) {
    upstream.closeAllConnections();
    upstream.close();
  }
});

async function startUpstream(handler: Parameters<typeof createServer>[1]): Promise<string> {
  const upstream = createServer(handler);
  running.upstreams.push(upstream);
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const address = upstream.address();
  if (!address || typeof address === 'string') throw new Error('no upstream port');
  return `http://127.0.0.1:${address.port}`;
}

async function startSwitchboard(): Promise<ApiSwitchboard> {
  running.switchboard = await startApiSwitchboard(0);
  return running.switchboard;
}

it('answers 503 until a test connects, then forwards to that test and only that test', async () => {
  const first = await startUpstream((_request, response) => response.end('first'));
  const second = await startUpstream((_request, response) => response.end('second'));
  const switchboard = await startSwitchboard();

  expect((await fetch(`${switchboard.origin}/api/health`)).status).toBe(503);
  switchboard.routeTo(first);
  expect(await (await fetch(`${switchboard.origin}/api/health`)).text()).toBe('first');
  switchboard.routeTo(second);
  expect(await (await fetch(`${switchboard.origin}/api/health`)).text()).toBe('second');
  switchboard.disconnect();
  expect((await fetch(`${switchboard.origin}/api/health`)).status).toBe(503);
});

it('passes a dropped upstream response on as a lost connection, never a made-up status', async () => {
  const dropping = await startUpstream(request => request.socket.destroy());
  const switchboard = await startSwitchboard();
  switchboard.routeTo(dropping);

  await expect(fetch(`${switchboard.origin}/api/groups/g/transactions`)).rejects.toThrow();
});

/** Sends a raw request target, which fetch would normalise, and resolves with the status. */
async function statusForTarget(origin: string, requestTarget: string): Promise<number> {
  const outgoing = request(origin, { path: requestTarget });
  outgoing.end();
  const [response] = await once(outgoing, 'response');
  response.resume();
  return response.statusCode;
}

it('keeps every request on the connected upstream, whatever host the request target names', async () => {
  const reached: string[] = [];
  const upstream = await startUpstream((incoming, response) => {
    reached.push(incoming.url ?? '');
    response.end();
  });
  const elsewhere = await startUpstream((_request, response) => {
    reached.push('elsewhere');
    response.end();
  });
  const switchboard = await startSwitchboard();
  switchboard.routeTo(upstream);
  const elsewhereHost = new URL(elsewhere).host;

  expect(await statusForTarget(switchboard.origin, `//${elsewhereHost}/api/me?a=1`)).toBe(200);
  expect(await statusForTarget(switchboard.origin, `${elsewhere}/api/me`)).toBe(200);
  expect(reached).toEqual(['/api/me?a=1', '/api/me']);
});

it('answers 400 to a request target that is not a URL, and keeps serving', async () => {
  const upstream = await startUpstream((_request, response) => response.end('up'));
  const switchboard = await startSwitchboard();
  switchboard.routeTo(upstream);

  expect(await statusForTarget(switchboard.origin, 'http://[')).toBe(400);
  expect(await (await fetch(`${switchboard.origin}/api/health`)).text()).toBe('up');
});

const seed: SessionSeed = {
  accountId: 'synthetic-account',
  cookie: 'speely_session=seeded-token',
  setCookie: 'speely_session=seeded-token; Max-Age=604800; Path=/; HttpOnly; SameSite=Strict',
};

it("adds the seeded session to the app's requests until the app sends it back itself", async () => {
  const upstreamCookies: (string | undefined)[] = [];
  const upstream = await startUpstream((incoming, response) => {
    upstreamCookies.push(incoming.headers.cookie);
    response.end();
  });
  const switchboard = await startSwitchboard();
  switchboard.routeTo(upstream, seed);

  const first = await fetch(`${switchboard.origin}/api/me`, {
    headers: { cookie: 'speely_session=stale; theme=dark' },
  });
  const preflight = await fetch(`${switchboard.origin}/api/me`, { method: 'OPTIONS' });
  await fetch(`${switchboard.origin}/api/me`, { headers: { cookie: seed.cookie } });
  const afterDelivery = await fetch(`${switchboard.origin}/api/me`);

  expect(first.headers.getSetCookie()).toEqual([seed.setCookie]);
  expect(preflight.headers.getSetCookie()).toEqual([]);
  expect(afterDelivery.headers.getSetCookie()).toEqual([]);
  expect(upstreamCookies).toEqual([
    'theme=dark; speely_session=seeded-token',
    undefined,
    seed.cookie,
    undefined,
  ]);
  expect(switchboard.seedDelivery()).toEqual({ injectedRequests: 1, delivered: true });
  switchboard.disconnect();
  expect(switchboard.seedDelivery()).toBeUndefined();
});

it('keeps a session cookie the server sets itself instead of adding the seed to it', async () => {
  const clearedSession = 'speely_session=; Max-Age=0; Path=/';
  const upstream = await startUpstream((_request, response) => {
    response.setHeader('set-cookie', [clearedSession]);
    response.end();
  });
  const switchboard = await startSwitchboard();
  switchboard.routeTo(upstream, seed);

  const response = await fetch(`${switchboard.origin}/api/auth/logout`, { method: 'POST' });

  expect(response.headers.getSetCookie()).toEqual([clearedSession]);
});

it('routes without a seed as before, adding no session', async () => {
  const upstreamCookies: (string | undefined)[] = [];
  const upstream = await startUpstream((incoming, response) => {
    upstreamCookies.push(incoming.headers.cookie);
    response.end();
  });
  const switchboard = await startSwitchboard();
  switchboard.routeTo(upstream);

  const response = await fetch(`${switchboard.origin}/api/me`);

  expect(response.headers.getSetCookie()).toEqual([]);
  expect(upstreamCookies).toEqual([undefined]);
  expect(switchboard.seedDelivery()).toBeUndefined();
});

it('seeds a new account through sign-up and a fixture account through sign-in', async () => {
  const signIns: { path: string; origin: string | undefined; credentials: unknown }[] = [];
  const upstream = await startUpstream((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => {
      signIns.push({
        path: incoming.url ?? '',
        origin: incoming.headers.origin,
        credentials: JSON.parse(Buffer.concat(chunks).toString('utf8')),
      });
      response.setHeader('set-cookie', [seed.setCookie]);
      response.end(JSON.stringify({ user: { id: 'synthetic-account' }, csrf: 'csrf' }));
    });
  });

  const newAccount = await startSeededSession(
    { type: 'new-account', name: 'iOS Tester' },
    upstream,
  );
  const fixtureAccount = await startSeededSession(
    { type: 'fixture-account', email: 'ios-fixture@example.test' },
    upstream,
  );

  expect(newAccount).toEqual(seed);
  expect(fixtureAccount).toEqual(seed);
  expect(signIns).toEqual([
    {
      path: '/api/auth/register',
      origin: 'capacitor://localhost',
      credentials: {
        name: 'iOS Tester',
        email: expect.stringMatching(/^ios-seeded-[0-9a-f-]{36}@example\.test$/),
        password: 'test-password-123!',
        categoryConsent: 'categories-v1',
      },
    },
    {
      path: '/api/auth/login',
      origin: 'capacitor://localhost',
      credentials: { email: 'ios-fixture@example.test', password: 'test-password-123!' },
    },
  ]);
});

it('refuses a seed the server did not issue a session for', async () => {
  const upstream = await startUpstream((_request, response) => {
    response.statusCode = 401;
    response.end(JSON.stringify({ error: '이메일 또는 비밀번호를 확인하세요.' }));
  });

  await expect(
    startSeededSession({ type: 'fixture-account', email: 'ios-fixture@example.test' }, upstream),
  ).rejects.toThrow('/api/auth/login answered 401');
});

it('starts every UI case signed in except those whose subject is the auth flow', () => {
  const formCases = suiteCases
    .filter(suiteCase => suiteCase.scheme === 'SpeelyUITests' && !suiteCase.seededSession)
    .map(suiteCase => suiteCase.name);

  expect(formCases).toEqual([
    'local',
    'session-restart',
    'password',
    'deletion',
    'remote-deletion',
  ]);
});

it('seeds each new account under the name its verifier looks the account up by', async () => {
  for (const suiteCase of suiteCases) {
    const plan = suiteCase.seededSession;
    if (plan?.type !== 'new-account' || !suiteCase.verifier) continue;
    expect(await readFile(suiteCase.verifier, 'utf8')).toContain(`'${plan.name}'`);
  }
});

it('names each case once, and every case runs a test method and verifier that exist', async () => {
  const names = suiteCases.map(suiteCase => suiteCase.name);
  expect(new Set(names).size).toBe(names.length);

  const sources = {
    SpeelyUITests: await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift', 'utf8'),
    SpeelyCryptoTests: await readFile('ios/App/SpeelyCryptoTests/SpeelyCryptoTests.swift', 'utf8'),
  };
  for (const suiteCase of suiteCases) {
    expect(sources[suiteCase.scheme]).toContain(`func ${suiteCase.method}() throws`);
    if (suiteCase.verifier)
      expect(await readFile(suiteCase.verifier, 'utf8')).toContain(suiteCase.method);
  }
});

it('runs every UI test method in the Swift source', async () => {
  const source = await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift', 'utf8');
  const methods = [...source.matchAll(/^ {2}func (test\w+)\(\) throws/gm)].map(match => match[1]);
  const covered = new Set(suiteCases.map(suiteCase => suiteCase.method));

  expect(methods.filter(method => !covered.has(method))).toEqual([]);
});

it('splits the unreadable-row file into three sections whose second is the notice', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'speely-ios-file-'));
  try {
    const written = await writeSyntheticCardFile(directory, { type: 'unreadable-row' });
    const sections = extractionInputs(written.raw);

    expect(sections).toHaveLength(3);
    expect(sections[1]).toContain('고객센터');
    expect(sections.filter(section => section.includes('고객센터'))).toHaveLength(1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
