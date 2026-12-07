import { categoryAgreement } from '../../domain/jev-category';
import { webkit, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { requireJevKey } from '../operations/jev-key';

const port = 4192,
  target = `http://127.0.0.1:${port}`;

const db = `.cache/webkit-outage-${Date.now()}.sqlite`;

// The local beta it starts refuses to run without the key; say so before anything starts.
requireJevKey(process.env, 'The WebKit server-outage eval');

await mkdir('reports', { recursive: true });

if (
  await fetch(`${target}/api/health`).then(
    () => true,
    () => false,
  )
)
  throw Error('Dedicated test port is already occupied');

let server: ChildProcess | undefined;

async function start() {
  server = spawn(process.execPath, ['--import', 'tsx', 'scripts/operations/local-beta.ts'], {
    env: { ...process.env, SPEELY_LOCAL_PORT: String(port), SPEELY_LOCAL_DB: db },
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  server.stderr?.resume();

  await expect
    .poll(
      async () => {
        if (server?.exitCode !== null) throw Error('Test server exited');
        return fetch(`${target}/api/health`).then(
          r => r.ok,
          () => false,
        );
      },
      { timeout: 20000 },
    )
    .toBe(true);
}

async function stop() {
  if (!server || server.exitCode !== null) return;

  const exited = once(server, 'exit');
  server.kill('SIGTERM');
  await exited;
}

const worker = await readFile('dist/speely-sw.js', 'utf8');

const allowed = JSON.parse(worker.match(/const URLS=(\[.*\]);/)![1]) as string[];

const report: Record<string, unknown> = {
  passed: false,
  engine: 'webkit',
  target,
  workerSha256: createHash('sha256').update(worker).digest('hex'),
  scope:
    'Actual compiled WebKit app and API; server process terminated and restarted with same SQLite, user retries. No simulated offline switch, automatic online event, model inference, Safari app or physical phone proof.',
};

const browser = await webkit.launch();

const context = await browser.newContext();

const page = await context.newPage();

try {
  await start();
  await page.goto(target);

  await page.waitForFunction(() => !!navigator.serviceWorker.controller, {}, { timeout: 20000 });
  await page.getByRole('tab', { name: '가입', exact: true }).click();
  await page.getByLabel('이름', { exact: true }).fill('WebKit 복구 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`webkit-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('checkbox', { name: categoryAgreement, exact: true }).check();
  await page.getByRole('button', { name: '내 가계부 만들기', exact: true }).click();
  await expect(page.locator('.big-money')).toHaveText('0원');

  const before = await page.evaluate(async () => {
    const r = await fetch('/api/me');
    if (!r.ok) throw Error('me failed');
    return (await r.json()).user.id;
  });

  await stop();
  expect(
    await fetch(`${target}/api/health`).then(
      () => true,
      () => false,
    ),
  ).toBe(false);
  report.serverStopped = true;
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
  await expect(page.locator('.big-money')).toHaveCount(0);
  await expect(page.locator('.auth-form form')).toHaveCount(0);

  const cached = await page.evaluate(async () => {
    const paths: string[] = [];

    for (const name of await caches.keys())
      if (name.startsWith('speely-shell-'))
        for (const request of await (await caches.open(name)).keys())
          paths.push(new URL(request.url).pathname);

    return paths.sort();
  });

  expect(cached).toEqual([...allowed].sort());
  report.cached = cached;
  report.unavailableReload = true;

  await start();
  await page.getByRole('button', { name: '연결 다시 시도', exact: true }).click();

  await expect(page.locator('.big-money')).toHaveText('0원');

  const after = await page.evaluate(async () => {
    const r = await fetch('/api/me');
    if (!r.ok) throw Error('me failed');
    return (await r.json()).user.id;
  });

  expect(after).toBe(before);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);

  report.sameAccountRecovered = true;
  report.passed = true;
} catch (error) {
  report.error = String(error);
  process.exitCode = 1;
} finally {
  await page
    .screenshot({ path: 'reports/webkit-server-outage.png', fullPage: true })
    .catch(() => {});
  await browser.close();
  await stop();
  await writeFile('reports/webkit-server-outage-eval.json', JSON.stringify(report, null, 2) + '\n');
}

console.log(report);
