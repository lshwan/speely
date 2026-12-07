import { categoryAgreement } from '../../domain/jev-category';
import { chromium, expect, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';

const target = process.env.SPEELY_BETA_EVAL_URL,
  database = process.env.SPEELY_BETA_EVAL_DB;

if (
  !target ||
  !database ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(target) ||
  !resolve(database).startsWith(resolve('.cache') + '/')
)
  throw new Error('Explicit loopback URL and isolated .cache database required');

await mkdir('reports', { recursive: true });

const browser = await chromium.launch();

const contexts = await Promise.all([browser.newContext(), browser.newContext()]);

const pages = await Promise.all(contexts.map(c => c.newPage()));

for (const page of pages) page.setDefaultTimeout(20000);

const report: Record<string, unknown> = {
  createdAt: new Date().toISOString(),
  passed: false,
  target,
  database,
  provenance:
    'Two isolated desktop browser sessions; compiled UI, actual API, Jev guard and on-device design model; synthetic manually entered spending; no extraction or native claim',
};

async function signup(page: Page, name: string) {
  await page.goto(target!);
  await page.getByRole('tab', { name: '가입', exact: true }).click();
  await page.getByLabel('이름', { exact: true }).fill(name);
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`shared-beta-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('checkbox', { name: categoryAgreement, exact: true }).check();
  await page.getByRole('button', { name: '내 가계부 만들기', exact: true }).click();
  await expect(page.locator('.big-money')).toHaveText('0원');
  return (await page.request.get(target + '/api/me')).json();
}

async function record(page: Page, amount: string) {
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('합성 공유 가게');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('시험카드');
  await page.getByLabel('금액', { exact: true }).fill(amount);
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function design(page: Page, prompt: string, theme: string, group: string) {
  await page.getByRole('button', { name: '나의 다이어리', exact: true }).click();
  await page.getByRole('textbox', { name: '원하는 다이어리 디자인', exact: true }).fill(prompt);
  await page.getByRole('button', { name: '디자인 생성', exact: true }).click();
  await expect(page.locator('.app')).toHaveClass(new RegExp(`theme-${theme}`), { timeout: 110000 });
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('저장');
  await page.reload();
  await page.getByRole('combobox', { name: '가계부 선택', exact: true }).selectOption(group);
  await expect(page.locator('.app')).toHaveClass(new RegExp(`theme-${theme}`));
}

async function ask(page: Page, total: string) {
  await page.getByRole('button', { name: '소비 이야기', exact: true }).click();
  await page
    .getByRole('textbox', { name: '소비 질문', exact: true })
    .fill('이번 달 내가 등록한 내역의 합계는?');
  const response = page.waitForResponse(
    r => r.url().endsWith('/chat') && r.request().method() === 'POST',
    { timeout: 110000 },
  );
  await page.getByRole('button', { name: '질문 보내기', exact: true }).click();
  const result = await response;
  expect(result.status()).toBe(200);
  await expect(page.locator('.message.assistant')).toContainText(total + '원', { timeout: 110000 });
  return result.json();
}

try {
  const [a, b] = pages;
  const first = await signup(a, '공유 시험 A');
  await record(a, '9000');

  await a.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  await a.getByRole('button', { name: '초대 코드 만들기' }).click();
  const token = await a.locator('input[readonly]').inputValue();

  const second = await signup(b, '공유 시험 B');
  await b.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  await b.getByRole('button', { name: '초대 코드로 참여', exact: true }).click();
  await b.getByLabel('초대 코드', { exact: true }).fill(token);
  await b.getByRole('button', { name: '함께 쓰기 시작' }).click();
  await expect(b.getByRole('status')).toContainText('참여했어요');

  const group = first.groups[0].id;
  await b.getByRole('combobox', { name: '가계부 선택', exact: true }).selectOption(group);
  await b.getByRole('button', { name: '나의 다이어리', exact: true }).click();
  await expect(b.locator('.big-money')).toHaveText('9,000원');
  await record(b, '5000');
  await expect(b.locator('.big-money')).toHaveText('14,000원');

  await a.reload();
  await expect(a.locator('.big-money')).toHaveText('14,000원');

  console.log('Shared ledger confirmed; generating two independent designs');

  await design(a, '복숭아 테마로 바꿔 줘. 기존 요소는 유지해.', 'peach', group);
  await design(b, '초록의 여유 테마로 바꿔 줘. 기존 요소는 유지해.', 'sage', group);

  await a.reload();
  await expect(a.locator('.app')).toHaveClass(/theme-peach/);
  await expect(a.locator('.big-money')).toHaveText('14,000원');

  console.log('Independent designs saved; asking the same question as both users');

  const ownA = await ask(a, '9,000'),
    ownB = await ask(b, '5,000');

  expect(ownA.query.ownerId).toBe(first.user.id);
  expect(ownB.query.ownerId).toBe(second.user.id);

  const db = new DatabaseSync(database, { readOnly: true });

  try {
    const rows = db
      .prepare('SELECT owner_id,payload FROM transactions WHERE group_id=?')
      .all(group);
    expect(rows).toHaveLength(2);
    expect(rows.map(r => JSON.parse(String(r.payload)).amount).sort((a, b) => a - b)).toEqual([
      5000, 9000,
    ]);
    const designs = db
      .prepare('SELECT user_id,payload FROM dashboards WHERE group_id=?')
      .all(group);
    expect(designs).toHaveLength(2);

    for (const [id, theme] of [
      [first.user.id, 'peach'],
      [second.user.id, 'sage'],
    ])
      expect(JSON.parse(String(designs.find(d => d.user_id === id)!.payload)).theme).toBe(theme);

    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {
    db.close();
  }

  report.passed = true;

  report.verified = {
    sharedTotal: 14000,
    firstRegisteredTotal: 9000,
    secondRegisteredTotal: 5000,
    personalThemes: ['peach', 'sage'],
    transactions: 2,
  };

  for (let i = 0; i < pages.length; i++)
    await pages[i].screenshot({ path: `reports/shared-beta-${i + 1}.png`, fullPage: true });
} catch (error) {
  report.error = String(error);
  process.exitCode = 1;

  for (let i = 0; i < pages.length; i++)
    await pages[i]
      .screenshot({ path: `reports/shared-beta-failure-${i + 1}.png`, fullPage: true })
      .catch(() => {});
} finally {
  await browser.close();
  await writeFile('reports/shared-beta-eval.json', JSON.stringify(report, null, 2) + '\n');
  console.log(report);
}
