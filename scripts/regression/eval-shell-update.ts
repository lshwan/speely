import { build } from 'vite';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { createHash } from 'node:crypto';

const root = resolve(`.cache/shell-update-${Date.now()}`);

await mkdir(root, { recursive: true });

await mkdir('reports', { recursive: true });

for (const version of ['a', 'b'])
  await build({
    configFile: resolve('vite.config.ts'),
    logLevel: 'error',
    build: { outDir: resolve(root, version) },
    plugins: [
      {
        name: 'synthetic-build-marker',
        transformIndexHtml: () => [
          { tag: 'meta', attrs: { name: 'speely-test-build', content: version }, injectTo: 'head' },
        ],
      },
    ],
  });

const sources = [
  'scripts/build/offline-shell-plugin.ts',
  'scripts/regression/eval-shell-update.ts',
  'vite.config.ts',
  'app/main.tsx',
];

const hashes = async () =>
  Object.fromEntries(
    await Promise.all(
      sources.map(async f => [
        f,
        createHash('sha256')
          .update(await readFile(f))
          .digest('hex'),
      ]),
    ),
  );

const before = await hashes();

let version = 'a',
  corrupt = false,
  corruptResponses = 0;

// Isolated static host with a 401 session fixture: no real account/API claims.
const server = createServer(async (req, res) => {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
  res.setHeader('Cache-Control', 'no-store');

  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');

  if (path.startsWith('/api/')) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end('{"error":"Not signed in"}');
    return;
  }

  const file = resolve(root, version, '.' + (path === '/' ? '/index.html' : path));

  if (!file.startsWith(resolve(root, version) + '/')) {
    res.writeHead(404);
    res.end();
    return;
  }

  try {
    const bytes = await readFile(file);
    const mime =
      (
        {
          '.html': 'text/html',
          '.js': 'text/javascript',
          '.css': 'text/css',
          '.wasm': 'application/wasm',
        } as Record<string, string>
      )[extname(file)] ?? 'application/octet-stream';
    res.setHeader('Content-Type', mime);

    if (corrupt && path.endsWith('.css')) {
      corruptResponses++;
      res.end('body {color:red}');
    } else res.end(bytes);
  } catch {
    res.writeHead(404);
    res.end();
  }
});

await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));

const address = server.address();

if (!address || typeof address === 'string') throw Error('Missing local address');

const origin = `http://127.0.0.1:${address.port}`;

const browser = await chromium.launch(),
  context = await browser.newContext();

const report: Record<string, unknown> = {
  passed: false,
  root,
  origin,
  before,
  scope:
    'Two real Chromium tabs and two compiled synthetic-marked builds; actual service-worker update/cache lifecycle; session endpoint is a 401 fixture, not API or model qualification',
};

try {
  const a = await context.newPage();
  await a.goto(origin);

  await a.waitForFunction(() => !!navigator.serviceWorker.controller);

  await a.evaluate(async () => {
    const c = await caches.open('unrelated-test-cache');
    await c.put('/sentinel', new Response('keep'));
  });

  const b = await context.newPage();
  await b.goto(origin);

  await a.getByLabel('이메일', { exact: true }).fill('unfinished-a@example.test');
  await b.getByLabel('이메일', { exact: true }).fill('unfinished-b@example.test');
  const oldCache = await a.evaluate(async () =>
    (await caches.keys()).find(k => k.startsWith('speely-shell-'))!,
  );

  version = 'b';
  corrupt = true;

  await a.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())!.update();
  });

  await expect.poll(() => corruptResponses).toBeGreaterThan(0);

  await expect
    .poll(() =>
      a.evaluate(async () => {
        const r = await navigator.serviceWorker.getRegistration();
        return !!r?.active && !r.installing && !r.waiting;
      }),
    )
    .toBe(true);

  expect(
    await a.evaluate(async () => (await caches.keys()).filter(k => k.startsWith('speely-shell-'))),
  ).toEqual([oldCache]);

  await context.setOffline(true);
  await b.reload();

  await expect(b.locator('meta[name="speely-test-build"]')).toHaveAttribute('content', 'a');

  await context.setOffline(false);
  corrupt = false;

  await a.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())!.update();
  });

  await expect
    .poll(() =>
      a.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting),
    )
    .toBe(true);
  await expect(a.getByLabel('이메일', { exact: true })).toHaveValue('unfinished-a@example.test');
  await expect(a.locator('meta[name="speely-test-build"]')).toHaveAttribute('content', 'a');
  await expect(b.locator('meta[name="speely-test-build"]')).toHaveAttribute('content', 'a');

  report.beforeClosingTab = await a.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();

    return {
      controller: navigator.serviceWorker.controller?.state,
      active: r?.active?.state,
      waiting: r?.waiting?.state,
      installing: r?.installing?.state,
    };
  });

  await b.close();

  report.afterClosingTab = await a.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();

    return {
      controller: navigator.serviceWorker.controller?.state,
      active: r?.active?.state,
      waiting: r?.waiting?.state,
      installing: r?.installing?.state,
    };
  });

  expect(
    await a.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting),
  ).toBe(true);
  await a.close();

  const next = await context.newPage();
  await next.goto(origin);

  await expect(next.locator('meta[name="speely-test-build"]')).toHaveAttribute('content', 'b');
  await expect
    .poll(() =>
      next.evaluate(async () => (await caches.keys()).filter(k => k.startsWith('speely-shell-'))),
    )
    .not.toContain(oldCache);
  expect(
    await next.evaluate(async () =>
      (await (await caches.open('unrelated-test-cache')).match('/sentinel'))?.text(),
    ),
  ).toBe('keep');

  const after = await hashes();
  expect(after).toEqual(before);

  report.after = after;
  report.corruptResponses = corruptResponses;
  report.failedUpdatePreservedOldCache = true;
  report.openTabsPreserved = true;
  report.lastTabCloseActivatedNewBuild = true;
  report.unrelatedCachePreserved = true;
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  await new Promise<void>(resolve => server.close(() => resolve()));
  await writeFile('reports/shell-update-eval.json', JSON.stringify(report, null, 2) + '\n');
}

console.log(report);
