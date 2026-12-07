import { afterEach, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import {
  nativeShellWorker,
  renderShellWorker,
  shellFileNames,
} from '../../scripts/build/offline-shell-plugin';

const origin = 'https://speely.test';

type WorkerEvent = { waitUntil?: (work: Promise<unknown>) => void } & Record<string, unknown>;

/** Runs a generated worker source against in-memory caches and a scripted network. */
function startWorker(source: string, network: (request: Request) => Promise<Response>) {
  const handlers = new Map<string, (event: WorkerEvent) => void>();
  const stores = new Map<string, Map<string, Response>>();
  const windowClients = [{ url: origin + '/', navigate: vi.fn(async () => undefined) }];
  const registration = { unregister: vi.fn(async () => true) };
  const skipWaiting = vi.fn(async () => undefined);
  const fetch = vi.fn(network);

  const openStore = (name: string) => {
    const store = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, store);
    return store;
  };

  const caches = {
    has: async (name: string) => stores.has(name),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      const store = openStore(name);
      return {
        match: async (path: string) => store.get(path)?.clone(),
        addAll: async (requests: Request[]) => {
          for (const request of requests) store.set(new URL(request.url).pathname, new Response());
        },
      };
    },
  };

  runInNewContext(source, {
    self: {
      location: new URL(origin),
      addEventListener: (type: string, handler: (event: WorkerEvent) => void) =>
        handlers.set(type, handler),
      skipWaiting,
      registration,
      clients: { claim: async () => undefined, matchAll: async () => windowClients },
    },
    caches,
    fetch,
    Request,
    Response,
    URL,
    setTimeout,
    clearTimeout,
  });

  const dispatch = async (type: string) => {
    let work: Promise<unknown> = Promise.resolve();
    handlers.get(type)?.({
      waitUntil: pending => {
        work = pending;
      },
    });
    await work;
  };

  const request = (path: string): Promise<Response> | undefined => {
    let response: Promise<Response> | undefined;
    handlers.get('fetch')?.({
      request: new Request(origin + path),
      respondWith: (pending: Promise<Response>) => (response = pending),
    });
    return response;
  };

  const cacheShell = (name: string, files: Record<string, string>) => {
    const store = openStore(name);
    for (const [path, body] of Object.entries(files)) store.set(path, new Response(body));
  };

  return { dispatch, request, cacheShell, stores, windowClients, registration, skipWaiting, fetch };
}

const encoder = new TextEncoder();

const shellSource = renderShellWorker([
  { name: 'index.html', bytes: encoder.encode('<html>new</html>') },
  { name: 'assets/app-new.js', bytes: encoder.encode('new()') },
]);

const shellCache = /const CACHE="([^"]+)"/.exec(shellSource)?.[1] ?? '';

afterEach(() => {
  vi.useRealTimers();
});

it('loads the deployed document from the network even when an older one is cached', async () => {
  const worker = startWorker(shellSource, async () => new Response('deployed'));
  worker.cacheShell(shellCache, { '/index.html': 'cached' });

  expect(await (await worker.request('/'))?.text()).toBe('deployed');
  expect(await (await worker.request('/index.html'))?.text()).toBe('deployed');
});

it('falls back to the cached document when offline or the server fails', async () => {
  const offline = startWorker(shellSource, async () => {
    throw new TypeError('Failed to fetch');
  });
  offline.cacheShell(shellCache, { '/index.html': 'cached' });
  expect(await (await offline.request('/'))?.text()).toBe('cached');

  const outage = startWorker(shellSource, async () => new Response('down', { status: 503 }));
  outage.cacheShell(shellCache, { '/index.html': 'cached' });
  expect(await (await outage.request('/'))?.text()).toBe('cached');
});

it('stops waiting for a stalled network and serves the cached document', async () => {
  vi.useFakeTimers();
  const worker = startWorker(shellSource, () => new Promise<Response>(() => undefined));
  worker.cacheShell(shellCache, { '/index.html': 'cached' });

  const response = worker.request('/');
  await vi.advanceTimersByTimeAsync(3000);

  expect(await (await response)?.text()).toBe('cached');
});

it('keeps waiting for a slow network when nothing is cached to fall back on', async () => {
  vi.useFakeTimers();
  const worker = startWorker(
    shellSource,
    () => new Promise<Response>(resolve => setTimeout(() => resolve(new Response('late')), 5000)),
  );

  const response = worker.request('/');
  await vi.advanceTimersByTimeAsync(5000);

  expect(await (await response)?.text()).toBe('late');
});

it('passes through the network error when nothing is cached yet', async () => {
  const worker = startWorker(shellSource, async () => {
    throw new TypeError('Failed to fetch');
  });

  expect((await worker.request('/'))?.type).toBe('error');
});

it('serves hashed assets from the cache without the network', async () => {
  const worker = startWorker(shellSource, async () => new Response('network'));
  worker.cacheShell(shellCache, { '/assets/app-new.js': 'cached asset' });

  expect(await (await worker.request('/assets/app-new.js'))?.text()).toBe('cached asset');
  expect(worker.fetch).not.toHaveBeenCalled();
  expect(worker.request('/api/session')).toBeUndefined();
});

it('the native worker takes over at once, clears shell caches, unregisters and reloads windows', async () => {
  const worker = startWorker(nativeShellWorker, async () => new Response('bundled'));
  worker.cacheShell('speely-shell-old', { '/index.html': 'stale' });
  worker.cacheShell('unrelated-cache', { '/sentinel': 'keep' });

  await worker.dispatch('install');
  expect(worker.skipWaiting).toHaveBeenCalled();

  await worker.dispatch('activate');
  expect([...worker.stores.keys()]).toEqual(['unrelated-cache']);
  expect(worker.registration.unregister).toHaveBeenCalled();
  expect(worker.windowClients[0]?.navigate).toHaveBeenCalledWith(origin + '/');
  expect(worker.request('/')).toBeUndefined();
});

it('precaches the shell and its scripts and styles, but not the handwriting font', () => {
  expect(
    shellFileNames([
      'sw.js',
      'assets/index-a1.js',
      'index.html',
      'assets/gowun-dodum-subset-b2.woff2',
      'assets/index-c3.css',
      'models/manifest.json',
    ]),
  ).toEqual(['assets/index-a1.js', 'assets/index-c3.css', 'index.html']);
});
