import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, request, type Server } from 'node:http';
import { once } from 'node:events';
import { afterEach, expect, it } from 'vitest';
import { startApiSwitchboard, type ApiSwitchboard } from '../../scripts/device/ios/api-switchboard';
import { writeSyntheticCardFile } from '../../scripts/device/ios/ios-file-fixture';
import { suiteCases } from '../../scripts/device/ios/ios-suite-cases';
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

it('splits the unreadable-row file into three sections whose second names no kind of merchant', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'speely-ios-file-'));
  try {
    const written = await writeSyntheticCardFile(directory, { type: 'unreadable-row' });
    const sections = extractionInputs(written.raw);

    expect(sections).toHaveLength(3);
    expect(sections[1]).toContain('합성가맹');
    expect(sections.filter(section => section.includes('합성가맹'))).toHaveLength(1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
