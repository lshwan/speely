import { test, expect, type Locator, type Page } from '@playwright/test';
import { registerSyntheticAccount, syntheticPassword } from './helpers/ledger-accounts';
import { openAppPage, type AppPage } from './helpers/ledger-views';

type Orientation = 'portrait' | 'landscape';

const orientations: ReadonlyArray<Orientation> = ['portrait', 'landscape'];

const ledgerPages: ReadonlyArray<AppPage> = [
  'transactions',
  'review',
  'share',
  'chat',
  'settings',
  'dashboard',
];

/** Narrower than this, a page body reads as a phone column stranded on a tablet screen. */
const minimumContentShare = 0.6;

/** iOS zooms the page into any focused field whose text is smaller than this. */
const iosFocusZoomFontPx = 16;

async function setOrientation(page: Page, orientation: Orientation): Promise<void> {
  const viewport = test.info().project.use.viewport;
  if (!viewport) throw new Error('The tablet project names no viewport');
  const shortSide = Math.min(viewport.width, viewport.height);
  const longSide = Math.max(viewport.width, viewport.height);
  await page.setViewportSize(
    orientation === 'portrait'
      ? { width: shortSide, height: longSide }
      : { width: longSide, height: shortSide },
  );
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    viewport: innerWidth,
  }));
  expect(widths.page).toBeLessThanOrEqual(widths.viewport + 1);
}

async function expectInsideViewport(page: Page, element: Locator): Promise<void> {
  const box = await element.boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error('The element or the viewport has no size');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
}

/** The side rail stays, and the page body uses the width beside it instead of a phone column. */
async function expectTabletShell(page: Page): Promise<void> {
  const layout = await page.evaluate(() => {
    const sidebar = document.querySelector('.sidebar')?.getBoundingClientRect();
    const main = document.querySelector('.main')?.getBoundingClientRect();
    return {
      sidebar: sidebar && { left: sidebar.left, height: sidebar.height },
      mainWidth: main?.width ?? 0,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
    };
  });
  expect(layout.sidebar?.left).toBe(0);
  expect(layout.sidebar?.height).toBeGreaterThanOrEqual(layout.viewportHeight - 1);
  expect(layout.mainWidth).toBeGreaterThanOrEqual(layout.viewportWidth * minimumContentShare);
  await expectNoSidewaysScroll(page);
}

async function expectNoFocusZoom(fields: Locator): Promise<void> {
  const fontSizes = await fields.evaluateAll(elements =>
    elements.map(element => parseFloat(getComputedStyle(element).fontSize)),
  );
  expect(fontSizes.length).toBeGreaterThan(0);
  for (const fontSize of fontSizes) expect(fontSize).toBeGreaterThanOrEqual(iosFocusZoomFontPx);
}

async function screenshot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `reports/tablet-${name}.png` });
}

for (const orientation of orientations) {
  test(`${orientation}: sign-in, entry, import dialog and ledger views fit a tablet`, async ({
    page,
    request,
  }) => {
    const account = await registerSyntheticAccount(request, '태블릿시험');
    await setOrientation(page, orientation);
    await page.goto('/');

    await page.getByRole('button', { name: '이미 계정이 있나요? 로그인', exact: true }).click();
    await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectInsideViewport(page, page.getByRole('button', { name: '로그인', exact: true }));
    await expectNoFocusZoom(page.locator('.auth-form input'));
    await screenshot(page, `sign-in-${orientation}`);
    await page.getByLabel('이메일', { exact: true }).fill(account.email);
    await page.getByLabel('비밀번호', { exact: true }).fill(syntheticPassword);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await expect(page.locator('.app')).toBeVisible();
    await expectTabletShell(page);

    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('카드 사용 원문')).toBeVisible();
    await expectInsideViewport(page, dialog);
    await expectNoFocusZoom(dialog.locator('textarea, input:not([type=file]), select'));
    const fileChooser = page.waitForEvent('filechooser');
    await dialog.getByLabel('내역 파일', { exact: true }).click();
    expect((await fileChooser).isMultiple()).toBe(false);
    await screenshot(page, `import-${orientation}`);

    await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
    await expect(page.getByLabel('어디에서', { exact: true })).toBeVisible();
    await expectInsideViewport(page, dialog);
    await expectNoFocusZoom(dialog.locator('input, select'));
    await page.getByLabel('어디에서', { exact: true }).fill('태블릿 카페');
    await page.getByLabel('카드·결제 수단', { exact: true }).fill('시험카드');
    await page.getByLabel('금액', { exact: true }).fill('4500');
    await page.getByLabel('금액', { exact: true }).focus();
    await expectInsideViewport(page, page.getByLabel('금액', { exact: true }));
    await screenshot(page, `entry-${orientation}`);
    await page.getByRole('button', { name: '기록 저장', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.big-money')).toContainText('4,500');

    for (const target of ledgerPages) {
      await openAppPage(page, target);
      await expectTabletShell(page);
      await screenshot(page, `${target}-${orientation}`);
    }
    await expectNoFocusZoom(page.locator('.prompt-bar input'));
  });
}
