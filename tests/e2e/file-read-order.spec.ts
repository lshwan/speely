import { suggestEveryCategoryAsOther } from './helpers/category-suggestions';
import { submitRegistration, showSignUp } from './helpers/registration';
import { extractedRow, routeJevExtraction } from './helpers/jev-extraction';
import { test, expect, type Page } from '@playwright/test';
import { openPreviewRow } from './helpers/import-steps';

async function setup(page: Page) {
  // Only schedule real File.arrayBuffer() reads. No model, API or financial result is replaced.
  await page.addInitScript(() => {
    const state = window as unknown as {
      fileReads: Map<string, { release: () => void; done: Promise<void> }>;
    };
    state.fileReads = new Map();
    const original = File.prototype.arrayBuffer;

    File.prototype.arrayBuffer = async function () {
      const text = await original.call(this);
      if (!this.name.startsWith('slow-')) return text;

      let release!: () => void;
      let finish!: () => void;

      const gate = new Promise<void>(resolve => {
        release = resolve;
      });
      const done = new Promise<void>(resolve => {
        finish = resolve;
      });
      state.fileReads.set(this.name, { release, done });

      try {
        await gate;
        if (this.name.includes('failed')) throw new Error('Synthetic delayed file read failure');
        return text;
      } finally {
        finish();
      }
    };
  });

  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('파일 순서 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`read-order-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
}

async function finishRead(page: Page, name: string) {
  await page.evaluate(async name => {
    const reads = (
      window as unknown as { fileReads: Map<string, { release: () => void; done: Promise<void> }> }
    ).fileReads;

    const read = reads.get(name);
    if (!read) throw new Error(`No slow read is waiting for ${name}.`);
    read.release();
    await read.done;

    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  }, name);
}

async function pendingFile(page: Page, name: string, text: string) {
  await page
    .locator('input[type=file]')
    .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect
    .poll(() =>
      page.evaluate(
        name => (window as unknown as { fileReads: Map<string, unknown> }).fileReads.has(name),
        name,
      ),
    )
    .toBe(true);
}

test('late older file cannot overwrite the latest selected file', async ({ page }) => {
  await setup(page);
  await pendingFile(page, 'slow-old.txt', 'OLDER FILE SOURCE');
  await page.locator('input[type=file]').setInputFiles({
    name: 'new.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('LATEST FILE SOURCE'),
  });
  const source = page.getByRole('textbox', { name: '카드 사용 원문', exact: true });
  await expect(source).toHaveValue('LATEST FILE SOURCE');
  await finishRead(page, 'slow-old.txt');
  await expect(source).toHaveValue('LATEST FILE SOURCE');
});

test('typing supersedes a pending file and stale read errors stay dismissed', async ({ page }) => {
  await setup(page);
  const source = page.getByRole('textbox', { name: '카드 사용 원문', exact: true });
  await pendingFile(page, 'slow-edit.txt', 'OLDER FILE SOURCE');

  await source.fill('MY LATEST EDIT');
  await finishRead(page, 'slow-edit.txt');

  await expect(source).toHaveValue('MY LATEST EDIT');
  await pendingFile(page, 'slow-failed.txt', 'FAILURE INPUT');

  await source.fill('MY NEXT EDIT');
  await finishRead(page, 'slow-failed.txt');

  await expect(source).toHaveValue('MY NEXT EDIT');
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
});

test('old text cannot be sent to the model while a replacement file is reading', async ({
  page,
}) => {
  await setup(page);
  const source = page.getByRole('textbox', { name: '카드 사용 원문', exact: true });
  const read = page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true });

  await source.fill('PREVIOUS SOURCE');
  await expect(read).toBeEnabled();

  await pendingFile(page, 'slow-replacement.txt', 'REPLACEMENT SOURCE');
  await expect(read).toBeDisabled();
  await expect(page.getByRole('status')).toContainText('파일을 읽고 있어요');
  await finishRead(page, 'slow-replacement.txt');

  await expect(source).toHaveValue('REPLACEMENT SOURCE');
  await expect(read).toBeEnabled();
});

test('current read failures preserve the original and a later valid file recovers', async ({
  page,
}) => {
  await setup(page);
  const source = page.getByRole('textbox', { name: '카드 사용 원문', exact: true });
  const read = page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true });
  await source.fill('PRESERVE THIS SOURCE');
  await pendingFile(page, 'slow-failed-current.txt', 'FAILED REPLACEMENT');
  await finishRead(page, 'slow-failed-current.txt');
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    'Synthetic delayed file read failure',
  );

  await expect(source).toHaveValue('PRESERVE THIS SOURCE');
  await expect(read).toBeEnabled();

  await page.locator('input[type=file]').setInputFiles({
    name: 'too-large.txt',
    mimeType: 'text/plain',
    buffer: Buffer.alloc(50001, 65),
  });
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    '50KB 이하의 텍스트 파일을 선택하세요.',
  );

  await expect(source).toHaveValue('PRESERVE THIS SOURCE');
  await expect(read).toBeEnabled();

  await page.locator('input[type=file]').setInputFiles({
    name: 'recovered.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('RECOVERED FILE'),
  });
  await expect(source).toHaveValue('RECOVERED FILE');

  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  await expect(read).toBeEnabled();
});

test('a failed replacement preserves edited review drafts (explicit extraction stub)', async ({
  page,
}) => {
  // This case isolates review state; it does not qualify real extraction.
  const reviewSource = '삼성카드 승인 9,000원 2026-09-09 12:30 REVIEW CAFE';
  await routeJevExtraction(page, () => ({
    status: 200,
    transactions: [
      {
        ...extractedRow({
          issuer: '삼성카드',
          merchant: 'REVIEW CAFE',
          amount: 9000,
          amountText: '9,000원',
          date: '2026-09-09',
          time: '12:30',
        }),
        category: '카페',
      },
    ],
  }));

  await setup(page);
  await page.getByRole('textbox', { name: '카드 사용 원문', exact: true }).fill(reviewSource);
  await suggestEveryCategoryAsOther(page);
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
  await openPreviewRow(page.locator('.draft'));
  const merchant = page.locator('.draft').getByRole('textbox', { name: '가맹점', exact: true });
  await merchant.fill('MY REVIEWED CAFE');
  await page.getByRole('button', { name: '이전', exact: true }).click();
  await pendingFile(page, 'slow-failed-review.txt', 'FAILED REPLACEMENT');
  await expect(page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true })).toHaveAttribute(
    'aria-disabled',
    'true',
  );

  await finishRead(page, 'slow-failed-review.txt');
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    'Synthetic delayed file read failure',
  );
  await page.getByRole('button', { name: '읽은 내역 1건 보기', exact: true }).click();
  await openPreviewRow(page.locator('.draft'));

  await expect(merchant).toHaveValue('MY REVIEWED CAFE');
  await expect(merchant).toBeEnabled();

  await expect(
    page.getByRole('button', { name: '확인한 내역 1건 등록', exact: true }),
  ).toBeEnabled();
});

test('closing a pending file read keeps the prior source and discards the late result', async ({
  page,
}) => {
  await setup(page);
  await page.getByLabel('카드 사용 원문', { exact: true }).fill('KEEP PRIOR SOURCE');
  await pendingFile(page, 'slow-close.txt', 'LATE FILE SOURCE');
  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await finishRead(page, 'slow-close.txt');
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await expect(page.getByLabel('카드 사용 원문', { exact: true })).toHaveValue('KEEP PRIOR SOURCE');
  await expect(page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true })).toBeEnabled();
});
