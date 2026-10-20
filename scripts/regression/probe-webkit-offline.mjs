import { createServer } from 'node:http';
import { webkit } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

await mkdir('reports', { recursive: true });

const results = [];

for (const isolation of [false, true])
  for (const outage of ['emulated', 'server-stopped']) {
    const server = createServer((req, res) => {
      if (isolation) {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
      }

      res.setHeader('Content-Type', req.url === '/sw.js' ? 'text/javascript' : 'text/html');
      res.end(
        req.url === '/sw.js'
          ? `self.addEventListener('install',e=>e.waitUntil(caches.open('test').then(c=>c.add('/'))));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request))));`
          : `<h1>cache probe</h1><script>navigator.serviceWorker.register('/sw.js')</script>`,
      );
    });

    await new Promise(r => server.listen(0, '127.0.0.1', r));

    const browser = await webkit.launch();
    const context = await browser.newContext();
    const page = await context.newPage();

    const row = { isolation, outage };
    let stopped = false;

    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      row.installed = true;
      row.cached = await page.evaluate(async () => !!(await caches.match('/')));

      if (outage === 'emulated') await context.setOffline(true);
      else {
        await new Promise(r => server.close(r));
        stopped = true;
      }

      await page.reload({ timeout: 15000 });
      row.offlineReload = await page.locator('h1').textContent();
    } catch (e) {
      row.error = String(e);
    } finally {
      await browser.close();
      if (!stopped) await new Promise(r => server.close(r));
    }

    results.push(row);
  }

await writeFile('reports/webkit-offline-minimal-probe.json', JSON.stringify(results, null, 2));

console.log(results);
