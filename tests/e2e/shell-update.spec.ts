import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import { nativeShellWorker, renderShellWorker } from '../../scripts/build/offline-shell-plugin';

type Deployment = { files: Record<string, string>; worker: string };

const contentTypes: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
};

const registerShell = `navigator.serviceWorker.register('/speely-sw.js',{updateViaCache:'none'});`;

/** A two-file build whose script stands in for app/main.tsx: web builds register the shell, native ones do not. */
function syntheticBuild(version: string, script: string): Record<string, string> {
  return {
    'index.html': `<!doctype html><meta name="speely-test-build" content="${version}"><script type="module" src="/assets/app-${version}.js"></script>`,
    [`assets/app-${version}.js`]: script,
  };
}

function webDeployment(version: string): Deployment {
  const files = syntheticBuild(version, registerShell);
  const encoder = new TextEncoder();
  const shellFiles = Object.entries(files).map(([name, body]) => ({
    name,
    bytes: encoder.encode(body),
  }));
  return { files, worker: renderShellWorker(shellFiles) };
}

function nativeDeployment(version: string): Deployment {
  return { files: syntheticBuild(version, ''), worker: nativeShellWorker };
}

/** The cache-first shell worker that older builds shipped, which served its own copy until every tab closed. */
function legacyDeployment(version: string): Deployment {
  const files = syntheticBuild(version, registerShell);
  const urls = Object.keys(files).map(name => '/' + name);
  const worker = `
const CACHE='speely-shell-legacy-${version}',URLS=${JSON.stringify(urls)},ALLOWED=new Set(URLS);
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(URLS))));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url),path=url.pathname==='/'?'/index.html':url.pathname;
  if(!ALLOWED.has(path))return;
  event.respondWith(caches.open(CACHE).then(cache=>cache.match(path)).then(cached=>cached||fetch(event.request)));
});`;
  return { files, worker };
}

/** A static host on a fresh port whose current deployment can be swapped mid-test. */
async function startHost() {
  let current: Deployment | undefined;

  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    const name = path === '/' ? 'index.html' : path.slice(1);
    const body = name === 'speely-sw.js' ? current?.worker : current?.files[name];
    response.setHeader('Cache-Control', 'no-store');

    if (body === undefined) {
      response.writeHead(404);
      response.end();
      return;
    }

    const extension = name.slice(name.lastIndexOf('.'));
    response.writeHead(200, { 'Content-Type': contentTypes[extension] ?? 'text/plain' });
    response.end(body);
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing local address');

  return {
    origin: `http://127.0.0.1:${address.port}`,
    deploy: (deployment: Deployment) => {
      current = deployment;
    },
    close: () =>
      new Promise<void>(resolve => {
        server.close(() => resolve());
        // A page still open keeps a connection, and close would wait for it until the test times out.
        server.closeAllConnections();
      }),
  };
}

const buildMarker = (page: Page) => page.locator('meta[name="speely-test-build"]');

async function launch(context: BrowserContext, origin: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(origin);
  return page;
}

async function waitForController(page: Page) {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

async function shellCacheNames(page: Page): Promise<string[]> {
  return page.evaluate(async () =>
    (await caches.keys()).filter(name => name.startsWith('speely-shell-')),
  );
}

test('a web deploy runs on the first launch after it and stays available offline', async ({
  context,
}) => {
  const host = await startHost();

  try {
    host.deploy(webDeployment('a'));
    const first = await launch(context, host.origin);
    await waitForController(first);
    await first.close();

    host.deploy(webDeployment('b'));
    const updated = await launch(context, host.origin);
    await expect(buildMarker(updated)).toHaveAttribute('content', 'b');

    await expect
      .poll(() =>
        updated.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting),
      )
      .toBe(true);
    await updated.close();

    await context.setOffline(true);
    const offline = await launch(context, host.origin);
    await expect(buildMarker(offline)).toHaveAttribute('content', 'b');
  } finally {
    await context.setOffline(false);
    await host.close();
  }
});

test('a native update replaces an older cache-first shell on its first launch', async ({
  context,
}) => {
  const host = await startHost();

  try {
    host.deploy(legacyDeployment('a'));
    const first = await launch(context, host.origin);
    await waitForController(first);
    await first.evaluate(async () => {
      await (await caches.open('unrelated-cache')).put('/sentinel', new Response('keep'));
    });
    await first.close();

    host.deploy(nativeDeployment('b'));
    const updated = await launch(context, host.origin);

    await expect(buildMarker(updated)).toHaveAttribute('content', 'b');
    await expect.poll(() => shellCacheNames(updated)).toEqual([]);
    expect(await updated.evaluate(() => navigator.serviceWorker.controller)).toBe(null);
    expect(
      await updated.evaluate(async () =>
        (await (await caches.open('unrelated-cache')).match('/sentinel'))?.text(),
      ),
    ).toBe('keep');
    await updated.close();

    const next = await launch(context, host.origin);
    await expect(buildMarker(next)).toHaveAttribute('content', 'b');
  } finally {
    await host.close();
  }
});
