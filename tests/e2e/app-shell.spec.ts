import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  createSharedCategory,
  joinLedger,
  registerSyntheticAccount,
  seedTransactions,
  selectLedger,
  waitForLedger,
  type SyntheticAccount,
} from './helpers/ledger-accounts';
import { openAppPage, type AppPage } from './helpers/ledger-views';
import { e2eOrigin } from './helpers/e2e-servers';
import { z } from 'zod';

const otherLedgerSchema = z.object({ id: z.string() });

const shellViewports = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 1024, height: 768 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

const phoneViewport = shellViewports[0];

const desktopViewport = shellViewports[2];

const framedPages: ReadonlyArray<AppPage> = ['transactions', 'review', 'share', 'chat', 'settings'];

const pagesWithImport: ReadonlyArray<AppPage> = ['dashboard', 'transactions', 'review'];

const pagesWithoutImport: ReadonlyArray<AppPage> = ['share', 'chat', 'settings'];

const seededRowCount = 14;

const textFloorPx = 11;

/** The lower part of a phone screen a thumb reaches without shifting grip. */
const thumbReachShare = 0.25;

/** Enough shared categories that their list outgrows the settings panel at every size. */
const seededCategoryCount = 20;

async function signInWithRows(page: Page): Promise<SyntheticAccount> {
  const account = await registerSyntheticAccount(page.request, '틀 시험');
  await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: Array.from({ length: seededRowCount }, (_, index) => ({
      merchant: `틀 시험 가게 ${index + 1}`,
      amount: 1_000 * (index + 1),
    })),
  });
  await page.goto('/');
  await waitForLedger(page);
  return account;
}

function importAction(page: Page): Locator {
  return page.getByRole('button', { name: '소비 가져오기', exact: true });
}

/** Neither the document nor a framed page's column scrolls; only content inside the body may. */
async function expectNoPageScroll(page: Page): Promise<void> {
  const heights = await page.evaluate(() => {
    const framedColumn = document.querySelector('.app:not(.page-dashboard) .main');
    return {
      page: document.documentElement.scrollHeight,
      viewport: innerHeight,
      columnContent: framedColumn?.scrollHeight ?? 0,
      columnBox: framedColumn?.clientHeight ?? 0,
    };
  });
  expect(heights.page).toBeLessThanOrEqual(heights.viewport + 1);
  expect(heights.columnContent).toBeLessThanOrEqual(heights.columnBox + 1);
}

test('every page except the dashboard fits one screen and scrolls only inside its body', async ({
  page,
}) => {
  const account = await signInWithRows(page);
  for (let i = 0; i < seededCategoryCount; i++)
    await createSharedCategory(page.request, {
      writer: account,
      groupId: account.personalGroupId,
      name: `틀 카테고리 ${i + 1}`,
      baseCategory: '식비',
    });
  await page.reload();
  await waitForLedger(page);

  for (const viewport of shellViewports) {
    await page.setViewportSize(viewport);
    for (const target of framedPages) {
      await openAppPage(page, target);
      await test.step(`${target} at ${viewport.name}`, () => expectNoPageScroll(page));
    }

    await openAppPage(page, 'settings');
    await page.getByRole('button', { name: '함께 쓰는 카테고리', exact: true }).click();
    const list = page.locator('.settings-list');
    const lastRow = list.locator('.group-category-row').last();
    expect(await list.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    await lastRow.scrollIntoViewIfNeeded();
    await expect(lastRow).toBeInViewport();
    await expectNoPageScroll(page);
  }
});

/** A landscape phone, and a portrait phone whose keyboard leaves a short frame: no zoom floor applies. */
const shortViewports = [
  { name: 'landscape phone', width: 844, height: 390 },
  { name: 'portrait phone with keyboard', width: 390, height: 380 },
] as const;

test('short frames that are not zoom keep the column fixed and scroll only inside the body', async ({
  page,
}) => {
  await signInWithRows(page);

  for (const viewport of shortViewports) {
    await page.setViewportSize(viewport);
    for (const target of framedPages) {
      await openAppPage(page, target);
      // The frame follows the new visible height on the next resize event.
      await test.step(`${target} at ${viewport.name}`, () =>
        expect(() => expectNoPageScroll(page)).toPass({ timeout: 5000 }));
    }
  }
});

/** An iPhone keyboard with its accessory bar, which shrinks only the visual viewport. */
const phoneKeyboardHeightPx = 336;

test('a keyboard that shrinks only the visual viewport leaves the framed page filling the screen behind it', async ({
  page,
}) => {
  await signInWithRows(page);
  await page.setViewportSize(phoneViewport);
  await openAppPage(page, 'settings');

  await page.evaluate(keyboardHeightPx => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error('This browser has no visualViewport to shrink');
    const shownHeight = viewport.height - keyboardHeightPx;
    Object.defineProperty(viewport, 'height', { configurable: true, get: () => shownHeight });
    viewport.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('resize'));
  }, phoneKeyboardHeightPx);

  // The keyboard pans the visual viewport down the layout viewport; the frame must still be there.
  await expect
    .poll(() =>
      page
        .locator('.app .main')
        .evaluate(
          frame => frame.getBoundingClientRect().bottom - document.documentElement.clientHeight,
        ),
    )
    .toBeGreaterThanOrEqual(-1);
  await expectNoPageScroll(page);
});

/** Short frames where the sidebar or tab bar must still reach every destination, and the 400% zoom frame. */
const navigationViewports = [
  ...shortViewports,
  { name: 'small landscape phone', width: 667, height: 375 },
  { name: '400% zoom', width: 320, height: 256 },
] as const;

const everyPage: ReadonlyArray<AppPage> = ['dashboard', ...framedPages];

const lastNavigationName = '소비 이야기';

/** Tabs forward from the first page tab until the last one holds focus. */
async function tabToLastNavigationItem(page: Page): Promise<Locator> {
  const pageTabs = page.locator('.sidebar nav button');
  const lastTab = pageTabs.last();
  await pageTabs.first().focus();
  for (let i = 0; i < everyPage.length; i++) {
    if (await lastTab.evaluate(element => element === document.activeElement)) return lastTab;
    await page.keyboard.press('Tab');
  }
  throw new Error('Tab never reached the last page tab');
}

test('every destination stays reachable by tap and keyboard in short frames', async ({ page }) => {
  await signInWithRows(page);

  for (const viewport of navigationViewports) {
    await page.setViewportSize(viewport);
    for (const start of everyPage) {
      await test.step(`${start} at ${viewport.name}`, async () => {
        await openAppPage(page, start);
        await page.locator('.sidebar').evaluate(element => element.scrollTo(0, 0));
        const lastTab = page.locator('.sidebar nav button').last();
        await expect(lastTab).toBeInViewport();
        await lastTab.click();
        await expect(page.locator('.app.page-chat')).toHaveCount(1);

        await openAppPage(page, start);
        const focusedTab = await tabToLastNavigationItem(page);
        await expect(focusedTab).toHaveAccessibleName(lastNavigationName);
        await expect(focusedTab).toBeInViewport();
        await page.keyboard.press('Enter');
        await expect(page.locator('.app.page-chat')).toHaveCount(1);
      });
    }
  }

  await page.setViewportSize(shortViewports[0]);
  const logout = page.locator('.sidebar').getByRole('button', { name: '로그아웃', exact: true });
  await logout.scrollIntoViewIfNeeded();
  await expect(logout).toBeInViewport();
});

test('printing a framed page prints its whole body, not the visible slice', async ({ page }) => {
  await signInWithRows(page);
  await page.setViewportSize(desktopViewport);
  await openAppPage(page, 'settings');
  await page.emulateMedia({ media: 'print' });

  const body = page.locator('.page-body');
  expect(await body.evaluate(element => element.scrollHeight <= element.clientHeight + 1)).toBe(
    true,
  );
  await openAppPage(page, 'transactions');
  await expect(importAction(page).first()).toBeHidden();
});

test('switching ledgers opens the other ledger at the top of the page body', async ({ page }) => {
  const account = await signInWithRows(page);
  await page.setViewportSize(desktopViewport);
  const created = await page.request.post(`${e2eOrigin()}/api/groups`, {
    headers: { origin: e2eOrigin(), 'x-csrf-token': account.csrf },
    data: { name: '틀 시험 두 번째 가계부' },
  });
  expect(created.status()).toBe(200);
  const otherLedgerId = otherLedgerSchema.parse(await created.json()).id;
  await page.reload();
  await waitForLedger(page);

  await openAppPage(page, 'transactions');
  const body = page.locator('.page-body');
  await body.evaluate(element => element.scrollTo(0, element.scrollHeight));
  expect(await body.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await selectLedger(page, otherLedgerId);
  await expect(page.locator('.app.page-transactions')).toHaveCount(1);
  expect(await page.locator('.page-body').evaluate(element => element.scrollTop)).toBe(0);
});

test('the import action shows only on the pages a new record changes, within thumb reach on phones', async ({
  page,
}) => {
  await signInWithRows(page);

  await page.setViewportSize(desktopViewport);
  for (const target of pagesWithImport) {
    await openAppPage(page, target);
    await expect(importAction(page).first()).toBeVisible();
  }
  for (const target of pagesWithoutImport) {
    await openAppPage(page, target);
    await expect(importAction(page)).toHaveCount(0);
  }

  await page.setViewportSize(phoneViewport);
  for (const target of pagesWithImport) {
    await openAppPage(page, target);
    const action = await importAction(page).first().boundingBox();
    const tabBar = await page.locator('.sidebar').boundingBox();
    if (!action || !tabBar) throw new Error('The import action or the tab bar has no box');
    expect(action.y).toBeGreaterThanOrEqual(
      phoneViewport.height * (1 - thumbReachShare) - tabBar.height,
    );
    expect(action.y + action.height).toBeLessThanOrEqual(tabBar.y);
    expect(action.x + action.width).toBeGreaterThan(phoneViewport.width / 2);
  }
  await importAction(page).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('the chrome has no Latin eyebrows, and the tab-bar labels meet the text floor', async ({
  page,
}) => {
  await signInWithRows(page);

  for (const viewport of [phoneViewport, desktopViewport]) {
    await page.setViewportSize(viewport);
    for (const target of [...pagesWithImport, ...pagesWithoutImport]) {
      await openAppPage(page, target);
      const chrome = await page
        .locator('.sidebar, .topbar, .page-heading')
        .evaluateAll(elements => elements.map(element => element.textContent ?? '').join(' '));
      expect(chrome).not.toMatch(/[A-Z]{2,}/);
    }
  }

  await page.setViewportSize(phoneViewport);
  const labelSizes = await page
    .locator('.sidebar nav button > span')
    .evaluateAll(labels => labels.map(label => parseFloat(getComputedStyle(label).fontSize)));
  expect(labelSizes).toHaveLength(5);
  for (const size of labelSizes) expect(size).toBeGreaterThanOrEqual(textFloorPx);
});

test('the topbar shows an offline chip while the connection is gone', async ({ page }) => {
  await signInWithRows(page);
  const offlineChip = page.locator('.topbar').getByText('오프라인', { exact: true });

  for (const viewport of [phoneViewport, desktopViewport]) {
    await page.setViewportSize(viewport);
    await expect(offlineChip).toHaveCount(0);
    await page.context().setOffline(true);
    await expect(offlineChip).toBeVisible();
    await page.context().setOffline(false);
    await expect(offlineChip).toHaveCount(0);
  }
});

test('the topbar names the ledger by its own name and counts its members once shared', async ({
  page,
  request,
}) => {
  const owner = await signInWithRows(page);
  await page.setViewportSize(desktopViewport);
  const ledgerChip = page.locator('.topbar .ledger-chip');
  const ledgerName = await page
    .getByRole('combobox', { name: '가계부 선택', exact: true })
    .evaluate(select =>
      select instanceof HTMLSelectElement ? (select.selectedOptions.item(0)?.text ?? '') : '',
    );

  await expect(ledgerChip).toHaveText(ledgerName);

  const member = await registerSyntheticAccount(request, '틀 시험 구성원');
  await joinLedger(
    { request: page.request, account: owner },
    { request, account: member },
    owner.personalGroupId,
  );
  await page.reload();
  await waitForLedger(page);
  await expect(ledgerChip).toHaveText(`${ledgerName}2명`);
  await expect(page.locator('.app')).not.toContainText('우리만의 가계부');
});
