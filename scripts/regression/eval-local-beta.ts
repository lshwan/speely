import { categoryAgreement } from '../../domain/jev-category';
import { chromium, webkit, expect, devices } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { seoulDate } from '../../domain/ledger';

const target = process.env.SPEELY_BETA_EVAL_URL;

const database = process.env.SPEELY_BETA_EVAL_DB;

if (
  !target ||
  !database ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(target) ||
  !resolve(database).startsWith(resolve('.cache') + '/')
)
  throw new Error('An explicit loopback test URL and isolated .cache database are required');

const view = process.env.SPEELY_BETA_EVAL_VIEW ?? 'desktop';

if (!['desktop', 'mobile'].includes(view)) throw new Error('Unknown beta viewport');

const engine = process.env.SPEELY_BETA_EVAL_ENGINE ?? 'chromium';

if (!['chromium', 'webkit'].includes(engine)) throw new Error('Unknown beta browser engine');

const reportName =
  (view === 'mobile' ? 'local-beta-compiled-mobile' : 'local-beta-compiled') +
  (engine === 'webkit' ? '-webkit' : '');

const directory = resolve(`.cache/local-beta-browser-${Date.now()}`);

await mkdir(directory, { recursive: true });

const browser = await (engine === 'webkit' ? webkit : chromium).launchPersistentContext(
  resolve(directory, 'profile'),
  { ...(view === 'mobile' ? devices['iPhone 13'] : {}), headless: true },
);

const page = await browser.newPage();

page.setDefaultTimeout(20000);

const report: Record<string, unknown> = {
  createdAt: new Date().toISOString(),
  passed: false,
  target,
  database,
  view,
  engine,
  provenance:
    'Compiled web assets, actual Jev reading and chat through the API, actual on-device model for diary design behind the Jev guard, real API/SQLite; synthetic input, no model or API substitution; not physical phone or Safari app qualification',
};

const violations: string[] = [];

const downloadStatuses: number[] = [];

// The source may leave only for Jev reading, which redacts it first; any other request carrying it is a leak.
let sourceSentElsewhere = false;

const raw = `삼성카드 승인 9,000원 KRW 테스트식당 ${seoulDate(new Date())} 12:30 일시불`;

page.on('console', message => {
  if (
    message.type() === 'error' &&
    /Content Security Policy|Refused to|Cross-Origin/i.test(message.text())
  )
    violations.push(message.text());
});

function containsSource(value: unknown): boolean {
  if (typeof value === 'string') return value.includes(raw);
  if (Array.isArray(value)) return value.some(containsSource);

  if (value && typeof value === 'object')
    return Object.entries(value).some(
      ([key, item]) => key === 'sourceExcerpt' || containsSource(item),
    );

  return false;
}

page.on('request', request => {
  const body = request.postData();
  if (!body || new URL(request.url()).pathname === '/api/extraction/read') return;

  try {
    if (containsSource(JSON.parse(body))) sourceSentElsewhere = true;
  } catch {
    if (containsSource(body)) sourceSentElsewhere = true;
  }
});

page.on('response', response => {
  if (response.url().endsWith('/models/extractor.gguf') && response.request().method() === 'GET')
    downloadStatuses.push(response.status());
});

await browser.tracing.start({ screenshots: true, snapshots: true });

try {
  await page.goto(target);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, {}, { timeout: 20000 });
  report.serviceWorkerControlled = true;
  report.shellCaches = await page.evaluate(async () =>
    (await caches.keys()).filter(key => key.startsWith('speely-shell-')),
  );

  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  expect(await page.locator('script[type=module]').getAttribute('src')).toMatch(/^\/assets\//);
  await page.getByRole('tab', { name: '가입', exact: true }).click();
  await page.getByLabel('이름', { exact: true }).fill('Local Beta Tester');
  const email = `local-beta-${crypto.randomUUID()}@example.test`;
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('checkbox', { name: categoryAgreement, exact: true }).check();
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('textbox', { name: '카드 사용 원문', exact: true }).fill(raw);
  console.log('Compiled app: starting actual Jev extraction');
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
  await expect(page.locator('.drafts').or(page.getByRole('dialog').getByRole('alert'))).toBeVisible(
    { timeout: 300000 },
  );
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '가맹점', exact: true })).toHaveValue(
    '테스트식당',
  );
  await expect(page.getByRole('spinbutton', { name: '금액', exact: true })).toHaveValue('9000');
  await page.getByRole('button', { name: '확인한 내역 1건 등록', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.big-money')).toHaveText('9,000원');
  report.extractionPassed = true;
  await page.getByRole('button', { name: /^분류 확인(?: \d+)?$/ }).click();
  await page.getByRole('combobox', { name: '테스트식당 분류', exact: true }).selectOption('식비');
  await page.getByRole('button', { name: '테스트식당 확인', exact: true }).click();
  await expect(page.getByRole('heading', { name: '모두 확인했어요' })).toBeVisible();
  report.classificationConfirmed = true;
  await page.getByRole('button', { name: '나의 다이어리', exact: true }).click();
  await page.reload();
  console.log('Compiled app: starting on-device diary generation behind the Jev guard');
  await page
    .getByRole('textbox', { name: '원하는 다이어리 디자인', exact: true })
    .fill('복숭아 테마로 바꿔 줘. 기존 요소는 유지해.');
  await page.getByRole('button', { name: '디자인 생성', exact: true }).click();
  await expect(page.locator('.app')).toHaveClass(/theme-peach/, { timeout: 110000 });
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('저장');

  await page.reload();
  await expect(page.locator('.app')).toHaveClass(/theme-peach/);

  await page.getByRole('button', { name: '소비 이야기', exact: true }).click();
  console.log('Compiled app: starting actual Jev expense question');
  await page
    .getByRole('textbox', { name: '소비 질문', exact: true })
    .fill('이번 달 전체 소비 합계를 보여줘. 모든 사람의 소비를 포함해.');
  await page.getByRole('button', { name: '질문 보내기', exact: true }).click();
  await expect(page.locator('.message.assistant')).toContainText('9,000원', { timeout: 110000 });
  const db = new DatabaseSync(database, { readOnly: true });

  try {
    const user = db.prepare('SELECT id FROM users WHERE email=?').get(email)!;
    const rows = db.prepare('SELECT payload FROM transactions WHERE owner_id=?').all(user.id);

    expect(rows).toHaveLength(1);
    expect(JSON.parse(String(rows[0].payload))).toMatchObject({
      amount: 9000,
      merchant: '테스트식당',
      kind: 'purchase',
      category: '식비',
      classification: 'confirmed',
    });

    report.persisted = { rows: 1, amount: 9000 };
  } finally {
    db.close();
  }

  expect(sourceSentElsewhere).toBe(false);
  expect(downloadStatuses).toEqual([]);
  expect(violations).toEqual([]);

  report.downloadStatuses = downloadStatuses;
  report.sourceSentElsewhere = sourceSentElsewhere;
  report.cspViolations = violations;
  report.passed = true;

  await page.screenshot({ path: `reports/${reportName}.png`, fullPage: true });
} catch (error) {
  report.error = String(error);
  report.cspViolations = violations;
  await page
    .screenshot({ path: `reports/${reportName}-failure.png`, fullPage: true })
    .catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.tracing.stop({ path: resolve(directory, 'trace.zip') });
  report.trace = resolve(directory, 'trace.zip');
  await browser.close();
  await writeFile(`reports/${reportName}-eval.json`, JSON.stringify(report, null, 2) + '\n');
}

console.log(report);
