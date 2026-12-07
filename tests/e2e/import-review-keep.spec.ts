import { suggestEveryCategoryAsOther } from './helpers/category-suggestions';
import { test, expect, type Page } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import {
  approveTableRows,
  nextTableStep,
  openPreviewRow,
  openPreviewRows,
} from './helpers/import-steps';

const raw = '가맹점,이용금액,이용일\n합성카페,3000,2026-08-01\n합성식당,11000,2026-08-02';

async function previewTableRows(page: Page) {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('확인 내역 보관 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`review-keep-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

  await page.getByLabel('카드 사용 원문', { exact: true }).fill(raw);
  await page.getByRole('button', { name: '표 구조 확인', exact: true }).click();
  await suggestEveryCategoryAsOther(page);
  await page.getByRole('combobox', { name: '가맹점 열', exact: true }).selectOption('1');
  await page.getByRole('combobox', { name: '이용금액 열', exact: true }).selectOption('2');
  await page.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('3');
  await nextTableStep(page);
  await page.getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true }).click();
  await nextTableStep(page);
  await approveTableRows(page, { issuer: '합성카드' });
  await page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();
  await expect(page.locator('.draft')).toHaveCount(2);
}

test('a failed save marks each draft to fix beside the register button', async ({ page }) => {
  await previewTableRows(page);
  const drafts = page.locator('.draft');
  await openPreviewRows(page);
  await drafts.nth(0).getByLabel('카드사', { exact: true }).fill('');
  await drafts.nth(1).getByLabel('날짜', { exact: true }).fill('');

  await page.getByRole('button', { name: '확인한 내역 2건 등록', exact: true }).click();

  const summary = page.locator('.save-problems');
  await expect(summary).toContainText('확인이 필요한 내역 2건 · 카드사, 날짜');
  await expect(summary).toBeInViewport();
  await expect(drafts.nth(0).locator('.draft-problem')).toHaveText('확인 필요 · 카드사');
  await expect(drafts.nth(1).locator('.draft-problem')).toHaveText('확인 필요 · 날짜');
  await expect(drafts.nth(1).getByLabel('날짜', { exact: true })).toHaveAttribute(
    'aria-invalid',
    'true',
  );

  const firstSummary = drafts.nth(0).locator('.draft-summary');
  await firstSummary.click();
  await expect(firstSummary).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: '첫 내역으로 이동', exact: true }).click();
  await expect(drafts.nth(0).getByLabel('카드사', { exact: true })).toBeFocused();
  await expect(drafts.nth(0).getByLabel('카드사', { exact: true })).toBeInViewport();

  await drafts.nth(0).getByLabel('카드사', { exact: true }).fill('합성카드');
  await expect(summary).toContainText('확인이 필요한 내역 1건 · 날짜');
  await expect(drafts.nth(0).locator('.draft-problem')).toHaveCount(0);

  await drafts.nth(1).getByLabel('날짜', { exact: true }).fill('2026-08-02');
  await expect(summary).toHaveCount(0);
  await page.getByRole('button', { name: '확인한 내역 2건 등록', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('closing over read drafts that are not kept asks first, and keeping survives a reload', async ({
  page,
}) => {
  await previewTableRows(page);
  const dialog = page.getByRole('dialog');
  const close = page.getByRole('button', { name: '가져오기 닫기', exact: true });
  const warning = '보관하지 않은 확인 내역은 사라질 수 있어요.';

  await close.click();
  await expect(dialog.getByRole('alert')).toHaveText(warning);
  await page.getByRole('button', { name: '계속 확인', exact: true }).click();
  await expect(dialog.getByText(warning)).toHaveCount(0);
  await expect(page.locator('.draft')).toHaveCount(2);

  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('alert')).toHaveText(warning);
  await page.getByRole('button', { name: '보관하고 닫기', exact: true }).click();
  await expect(dialog).toBeHidden();

  await page.reload();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }).click();
  await expect(page.locator('.draft')).toHaveCount(2);
  await expect(page.locator('.kept-badge')).toHaveText('보관됨');

  await close.click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await openPreviewRow(page.locator('.draft').nth(0));
  await page.locator('.draft').nth(0).getByLabel('카드사', { exact: true }).fill('수정카드');
  await expect(page.locator('.kept-badge')).toHaveCount(0);
  await close.click();
  await page.getByRole('button', { name: '보관하지 않고 닫기', exact: true }).click();
  await expect(dialog).toBeHidden();
});

test('a refused save shows its reason above the register button, a lost one beside the recovery, which closes without asking', async ({
  page,
}) => {
  await previewTableRows(page);
  const register = page.getByRole('button', { name: '확인한 내역 2건 등록', exact: true });

  await page.route('**/api/groups/*/transactions', route =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 400, json: { error: '합성 거절 사유' } })
      : route.fallback(),
  );
  await register.click();
  const refusal = page.locator('.drafts .error');
  await expect(refusal).toContainText('합성 거절 사유');
  await expect(refusal).toBeInViewport();

  await page.unroute('**/api/groups/*/transactions');
  await page.route('**/api/groups/*/transactions', route =>
    route.request().method() === 'POST' ? route.abort() : route.fallback(),
  );
  await register.click();
  await expect(page.locator('.draft')).toHaveCount(0);
  await expect(page.getByRole('dialog').getByRole('alert').first()).toContainText(
    '서버에 연결하지 못했어요',
  );

  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('closing from the manual tab still asks while read drafts are not kept', async ({ page }) => {
  await previewTableRows(page);
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();

  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    '보관하지 않은 확인 내역은 사라질 수 있어요.',
  );
  await page.getByRole('button', { name: '보관하지 않고 닫기', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

async function recordManually(page: Page, merchant: string, amountWon = 4800) {
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill(merchant);
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('합성카드');
  await page.getByLabel('금액', { exact: true }).fill(String(amountWon));
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
}

test('a manual save beside unkept read drafts asks before the sheet closes', async ({ page }) => {
  await previewTableRows(page);
  const dialog = page.getByRole('dialog');

  await recordManually(page, '합성 직접 기록');
  await expect(dialog.getByRole('alert')).toHaveText('보관하지 않은 확인 내역은 사라질 수 있어요.');
  await expect(dialog.getByRole('status')).toHaveText('직접 기록을 저장했어요.');
  await page.getByRole('button', { name: '계속 확인', exact: true }).click();
  await expect(page.locator('.draft')).toHaveCount(2);

  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await page.getByRole('button', { name: '보관하지 않고 닫기', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expectLedgerShows(page, ['합성 직접 기록']);
});

async function expectLedgerShows(page: Page, merchants: readonly string[]) {
  await expect(page.getByText('소비를 가져왔어요. 분류 확인함에서 확인하세요.')).toBeVisible();
  await page.getByRole('button', { name: '소비 내역', exact: true }).click();
  const shown = page.locator('.transaction-detail strong');
  await expect(shown).toHaveCount(merchants.length);
  for (const merchant of merchants)
    await expect(shown.filter({ hasText: merchant })).toHaveCount(1);
}

test('manual saves held behind the prompt all reach the ledger once the preview registers', async ({
  page,
}) => {
  await previewTableRows(page);
  const keepReviewing = page.getByRole('button', { name: '계속 확인', exact: true });

  await recordManually(page, '합성 첫 기록', 4800);
  await keepReviewing.click();
  await recordManually(page, '합성 둘째 기록', 7300);
  await keepReviewing.click();
  await page.getByRole('button', { name: '확인한 내역 2건 등록', exact: true }).click();

  await expect(page.getByRole('dialog')).toBeHidden();
  await expectLedgerShows(page, ['합성 첫 기록', '합성 둘째 기록', '합성카페', '합성식당']);
});

test('a failed manual save still asks before closing over read drafts it does not hold', async ({
  page,
}) => {
  await previewTableRows(page);
  await page.route('**/api/groups/*/transactions', route =>
    route.request().method() === 'POST' ? route.abort() : route.fallback(),
  );

  await recordManually(page, '합성 실패 기록');
  await expect(page.getByRole('dialog').getByRole('alert').first()).toContainText(
    '서버에 연결하지 못했어요',
  );
  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await expect(page.getByText('보관하지 않은 확인 내역은 사라질 수 있어요.')).toBeVisible();
});
