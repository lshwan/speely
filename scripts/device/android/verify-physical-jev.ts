import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { Store } from '../../../server/store';
import { categoryResponseSchema } from '../../../domain/jev-category';

// Read-only with respect to ledger/drafts. Sends two synthetic merchant names
// via the installed app's real native HTTP bridge and logged-in session.
const store = await Store.openSqlite('.cache/physical-beta.sqlite');

const ledgerHash = async () =>
  createHash('sha256')
    .update(JSON.stringify(await store.db.prepare('SELECT * FROM transactions ORDER BY id').all()))
    .digest('hex');

const before = await ledgerHash();

const browser = await chromium.connectOverCDP('http://127.0.0.1:9227');

try {
  const page = browser
    .contexts()
    .flatMap(context => context.pages())
    .find(page => page.url().startsWith('https://localhost'));
  if (!page) throw new Error('Installed native app unavailable');

  const response = await page.evaluate(async () => {
    const bridge = (
      window as unknown as {
        Capacitor: {
          Plugins: {
            CapacitorHttp: {
              request: (options: unknown) => Promise<{ status: number; data: unknown }>;
            };
          };
        };
      }
    ).Capacitor.Plugins.CapacitorHttp;
    const me = await bridge.request({
      url: 'http://127.0.0.1:4183/api/me',
      method: 'GET',
      responseType: 'json',
    });
    if (me.status !== 200) throw new Error('Native session unavailable');
    const user = typeof me.data === 'string' ? JSON.parse(me.data) : me.data;
    const started = Date.now();

    const result = await bridge.request({
      url: 'http://127.0.0.1:4183/api/categories/suggest',
      method: 'POST',
      headers: {
        Origin: 'https://localhost',
        'Content-Type': 'application/json',
        'x-csrf-token': user.csrf,
      },
      data: { merchants: ['시내버스 운임', '산책 커피숍'] },
      responseType: 'json',
      connectTimeout: 30000,
      readTimeout: 30000,
    });

    return { status: result.status, data: result.data, elapsedMs: Date.now() - started };
  });

  if (response.status !== 200) throw new Error(`Native Jev HTTP ${response.status}`);
  const result = categoryResponseSchema.parse(
    typeof response.data === 'string' ? JSON.parse(response.data) : response.data,
  );
  if (result.categories.map(row => row.category).join(',') !== '교통,카페')
    throw new Error('Unexpected synthetic categories');
  if ((await ledgerHash()) !== before) throw new Error('Ledger changed during probe');
  const restored = JSON.parse(await readFile('reports/s24-jev-update-after.json', 'utf8'));

  const draftHash = await page.evaluate(async () => {
    const value = {
      raw: document.querySelector('textarea')?.value,
      rows: [...document.querySelectorAll('.draft')].map(r =>
        [...r.querySelectorAll<HTMLInputElement>('input,select')].map(e => ({
          label: e.getAttribute('aria-label'),
          value: e.value,
          type: e.type,
          checked: e.checked,
        })),
      ),
    };

    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify(value)),
    );
    return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
  });

  if (draftHash !== restored.sha256) throw new Error('Preview changed during probe');

  const report = {
    at: new Date().toISOString(),
    model: result.model,
    categories: result.categories,
    elapsedMs: response.elapsedMs,
    ledgerUnchanged: true,
    previewUnchanged: true,
    scope:
      'Physical S24 installed Android app native Capacitor HTTP -> local API -> real Jev. Two synthetic names only; not a user transaction classification button test. Existing 60-row preview untouched.',
  };

  await writeFile('reports/s24-jev-native-api.json', JSON.stringify(report, null, 2) + '\n');
  console.log(report);
} finally {
  await store.close();
  await browser.close();
}
