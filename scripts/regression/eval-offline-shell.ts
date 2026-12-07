import { categoryAgreement } from '../../domain/jev-category';
import { chromium, webkit, expect } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const target = process.env.SPEELY_BETA_EVAL_URL;

const corrupt = process.env.SPEELY_SHELL_CORRUPT === '1';

const engine = process.env.SPEELY_SHELL_ENGINE ?? 'chromium';

if (!['chromium', 'webkit'].includes(engine))
  throw Error('SPEELY_SHELL_ENGINE must be chromium or webkit');

if (corrupt && engine !== 'chromium')
  throw Error('Service worker request interception is only verified in Chromium');

const reportName =
  (corrupt ? 'offline-shell-corruption' : 'offline-shell') + (engine === 'webkit' ? '-webkit' : '');

if (!target || !/^http:\/\/127\.0\.0\.1:\d+$/.test(target))
  throw Error('Explicit isolated loopback beta URL required');

await mkdir('reports', { recursive: true });

const worker = await readFile('dist/speely-sw.js', 'utf8');

const allowed = JSON.parse(worker.match(/const URLS=(\[.*\]);/)![1]) as string[];

const report: Record<string, unknown> = {
  passed: false,
  target,
  engine,
  workerSha256: createHash('sha256').update(worker).digest('hex'),
  scope:
    'Compiled browser service worker, actual offline reload and authenticated reconnect; synthetic account, not Safari app/native/physical device or offline ledger access',
};

const browser = await (engine === 'webkit' ? webkit : chromium).launch();

const context = await browser.newContext();

const page = await context.newPage();

try {
  let tampered = 0;

  if (corrupt)
    await context.route('**/assets/*.css', async route => {
      if (!route.request().serviceWorker()) return route.continue();

      tampered++;
      await route.fulfill({ status: 200, contentType: 'text/css', body: 'body {color: red}' });
    });

  await page.goto(target);

  if (corrupt) {
    await expect.poll(() => tampered).toBeGreaterThan(0);
    await expect
      .poll(() =>
        page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length),
      )
      .toBe(0);
    expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBe(null);
    expect(
      await page.evaluate(async () =>
        (await caches.keys()).filter(name => name.startsWith('speely-shell-')),
      ),
    ).toEqual([]);
    await expect(page.getByRole('tab', { name: '가입', exact: true })).toBeVisible();
    await context.unroute('**/assets/*.css');
    await page.evaluate(() =>
      navigator.serviceWorker.register('/speely-sw.js', { updateViaCache: 'none' }),
    );

    report.corruptInstallRejected = true;
    report.tamperedResponses = tampered;
  }

  await page.waitForFunction(() => !!navigator.serviceWorker.controller, {}, { timeout: 20000 });
  report.workerControlled = true;
  await page.getByRole('tab', { name: '가입', exact: true }).click();
  await page.getByLabel('이름', { exact: true }).fill('오프라인 화면 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`shell-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('checkbox', { name: categoryAgreement, exact: true }).check();
  await page.getByRole('button', { name: '내 가계부 만들기', exact: true }).click();
  await expect(page.locator('.big-money')).toHaveText('0원');
  report.authenticatedOnline = true;

  report.cachedBeforeOffline = await page.evaluate(async () => {
    const paths: string[] = [];

    for (const name of await caches.keys())
      if (name.startsWith('speely-shell-'))
        for (const request of await (await caches.open(name)).keys())
          paths.push(new URL(request.url).pathname);

    return paths.sort();
  });

  expect(report.cachedBeforeOffline).toEqual([...allowed].sort());
  report.stage = 'offline-reload';

  await context.setOffline(true);
  await page.reload();

  await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
  await expect(page.locator('.big-money')).toHaveCount(0);

  const cached = await page.evaluate(async () => {
    const rows: string[] = [];

    for (const name of await caches.keys())
      if (name.startsWith('speely-shell-'))
        for (const request of await (await caches.open(name)).keys())
          rows.push(new URL(request.url).pathname);

    return rows.sort();
  });

  expect(cached).toEqual([...allowed].sort());
  expect(cached.some(path => path.startsWith('/api/') || path.startsWith('/models/'))).toBe(false);
  report.stage = 'authenticated-reconnect';
  await context.setOffline(false);
  await expect(page.locator('.big-money')).toHaveText('0원', { timeout: 20000 });
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);

  report.cached = cached;
  report.offlineReload = true;
  report.authenticatedReconnect = true;
  report.passed = true;
} catch (error) {
  report.error = String(error);
  process.exitCode = 1;
} finally {
  await context.setOffline(false);
  await page.screenshot({ path: `reports/${reportName}.png`, fullPage: true }).catch(() => {});
  await browser.close();
  await writeFile(`reports/${reportName}-eval.json`, JSON.stringify(report, null, 2) + '\n');
}

console.log(report);
