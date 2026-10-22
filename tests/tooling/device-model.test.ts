import { afterEach, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseMemoryInfo } from '../device/helpers/app-memory';
import { isDeviceModelRunRequested } from '../device/helpers/device-model';
import { startRecordingProxy, type RecordingProxy } from '../device/helpers/recording-proxy';

const modelBodyBytes = 1024 * 1024;
const chunkBytes = 64 * 1024;

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function closeServer(server: Server): Promise<void> {
  return new Promise(resolve => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

async function listenOnFreePort(server: Server): Promise<number> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => closeServer(server));
  const address: AddressInfo | string | null = server.address();
  if (!address || typeof address === 'string') throw new Error('server has no TCP port');
  return address.port;
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const address = probe.address();
  await new Promise<void>(resolve => probe.close(() => resolve()));
  if (!address || typeof address === 'string') throw new Error('probe has no TCP port');
  return address.port;
}

/** A stand-in suite server: a small JSON route and a model file sent in chunks. */
async function startUpstream(): Promise<number> {
  const upstream = createServer((request, response) => {
    if (request.url === '/models/extractor.gguf') {
      response.writeHead(200, { 'content-length': modelBodyBytes });
      for (let sent = 0; sent < modelBodyBytes; sent += chunkBytes)
        response.write(Buffer.alloc(chunkBytes, 7));
      response.end();
      return;
    }
    response.writeHead(201, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ ok: true }));
  });
  return listenOnFreePort(upstream);
}

async function startProxy(): Promise<{ proxy: RecordingProxy; origin: string }> {
  const serverPort = await startUpstream();
  const port = await freePort();
  const proxy = await startRecordingProxy({ port, serverPort });
  cleanups.push(() => proxy.close());
  return { proxy, origin: `http://127.0.0.1:${port}` };
}

it('forwards requests and records each one without its query', async () => {
  const { proxy, origin } = await startProxy();

  const response = await fetch(`${origin}/api/groups/g1/design/guard?secret=1`, {
    method: 'POST',
    body: '{}',
  });

  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ ok: true });
  await vi.waitFor(() => expect(proxy.requests()).toHaveLength(1));
  expect(proxy.requests()[0]).toMatchObject({
    method: 'POST',
    path: '/api/groups/g1/design/guard',
    isRangeRequest: false,
    status: 201,
    outcome: 'completed',
  });
});

it('cuts only the next response to the chosen path, after the chosen number of bytes', async () => {
  const { proxy, origin } = await startProxy();
  const cutAfterBytes = 256 * 1024;
  proxy.interruptNextResponse({ path: '/models/extractor.gguf', afterBytes: cutAfterBytes });

  const api = await fetch(`${origin}/api/me`);
  expect(api.status).toBe(201);
  await api.arrayBuffer();
  const interrupted = await fetch(`${origin}/models/extractor.gguf`);
  await expect(interrupted.arrayBuffer()).rejects.toThrow();
  const retried = await fetch(`${origin}/models/extractor.gguf`);
  expect((await retried.arrayBuffer()).byteLength).toBe(modelBodyBytes);

  await vi.waitFor(() => expect(proxy.requests()).toHaveLength(3));
  const downloads = proxy.requests().filter(request => request.path === '/models/extractor.gguf');
  const [cut, whole] = [...downloads].sort((left, right) => left.startedAtMs - right.startedAtMs);
  expect(cut.outcome).toBe('interrupted');
  expect(cut.responseBytes).toBeGreaterThanOrEqual(cutAfterBytes);
  expect(cut.responseBytes).toBeLessThan(modelBodyBytes);
  expect(whole).toMatchObject({ status: 200, outcome: 'completed', responseBytes: modelBodyBytes });
});

it('reads total PSS and RSS from dumpsys meminfo, and nothing when the app is not running', () => {
  const current =
    '** MEMINFO in pid 1234 [app.speely.diary] **\n' +
    '                   Pss  Private\n' +
    '           TOTAL PSS:   812345            TOTAL RSS:   901234       TOTAL SWAP PSS:     12\n';
  const older = '** MEMINFO in pid 1234 [app.speely.diary] **\n        TOTAL   654321   600000\n';

  expect(parseMemoryInfo(current)).toEqual({ pssKb: 812345, rssKb: 901234 });
  expect(parseMemoryInfo(older)).toEqual({ pssKb: 654321, rssKb: undefined });
  expect(parseMemoryInfo('No process found for: app.speely.diary\n')).toBeUndefined();
});

it('runs the on-device design spec only when explicitly asked for, and refuses any other value', () => {
  expect(isDeviceModelRunRequested({})).toBe(false);
  expect(isDeviceModelRunRequested({ SPEELY_DEVICE_MODEL: '' })).toBe(false);
  expect(isDeviceModelRunRequested({ SPEELY_DEVICE_MODEL: '1' })).toBe(true);
  for (const mistaken of ['true', '0', 'yes'])
    expect(() => isDeviceModelRunRequested({ SPEELY_DEVICE_MODEL: mistaken })).toThrow(
      'SPEELY_DEVICE_MODEL must be 1',
    );
});
