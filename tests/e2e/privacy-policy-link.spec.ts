import { test, expect, type Page } from '@playwright/test';
import { categoryPolicySection } from '../../domain/policy-pages';
import { submitRegistration, showSignUp } from './helpers/registration';
import { axeViolations } from './helpers/axe-violations';
import { currentE2eSlot, e2eSlotApiPort } from './helpers/e2e-servers';

const privacyPolicyUrl = '/privacy';

const policyPagePaths = ['/privacy', '/account-deletion'] as const;

const readingViewports = [
  { width: 390, height: 844 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
] as const;

const policyTypeFloorPx = 13;

function policyPageUrl(path: string): string {
  return `http://127.0.0.1:${e2eSlotApiPort(currentE2eSlot())}${path}`;
}

test('sign-up and settings link to the public privacy policy', async ({ page }, info) => {
  await page.goto('/');
  const policyLink = page.getByRole('link', { name: '개인정보 처리방침', exact: true });
  await expect(policyLink).toHaveAttribute('href', privacyPolicyUrl);

  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('방침 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`policy-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  const settingsName = info.project.name === 'mobile' ? '설정 열기' : '설정';
  await page.getByRole('button', { name: settingsName, exact: true }).click();
  await expect(policyLink).toHaveAttribute('href', privacyPolicyUrl);
});

/** The smallest computed font size of any element that holds its own visible text. */
function smallestTextSizePx(page: Page): Promise<number> {
  return page.evaluate(() => {
    const textElements = [...document.querySelectorAll('body *')].filter(element =>
      [...element.childNodes].some(
        node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      ),
    );
    return Math.min(
      ...textElements.map(element => Number.parseFloat(getComputedStyle(element).fontSize)),
    );
  });
}

/** Table rows whose cells sit side by side rather than stacked under each other. */
function rowsWithSideBySideCells(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      [...document.querySelectorAll('tbody tr')].filter(
        row =>
          new Set([...row.children].map(cell => Math.round(cell.getBoundingClientRect().left)))
            .size > 1,
      ).length,
  );
}

for (const path of policyPagePaths) {
  test(`${path} reads without sideways scroll and links back to the app`, async ({ page }) => {
    for (const viewport of readingViewports) {
      await page.setViewportSize(viewport);
      await page.goto(policyPageUrl(path));

      const backLink = page.getByRole('link', { name: 'Speely 홈으로 돌아가기', exact: true });
      await expect(backLink).toBeVisible();
      await expect(backLink).toHaveAttribute('href', '/');

      const widths = await page.evaluate(() => ({
        content: document.documentElement.scrollWidth,
        viewport: document.documentElement.clientWidth,
      }));
      expect(widths.content, `${path} at ${viewport.width}px`).toBeLessThanOrEqual(widths.viewport);
      expect(await smallestTextSizePx(page)).toBeGreaterThanOrEqual(policyTypeFloorPx);

      if (viewport.width < 640) expect(await rowsWithSideBySideCells(page)).toBe(0);

      expect(await axeViolations(page, `${path} at ${viewport.width}px`)).toEqual([]);
    }
  });
}

test('a linked policy section opens with its heading below the sticky header', async ({ page }) => {
  await page.setViewportSize(readingViewports[0]);
  await page.goto(policyPageUrl(`/privacy#${categoryPolicySection}`));

  const headerBox = await page.locator('.policy-bar').boundingBox();
  const headingBox = await page.locator(`#${categoryPolicySection}`).boundingBox();
  expect(headerBox).not.toBeNull();
  expect(headingBox).not.toBeNull();
  expect(headingBox?.y ?? 0).toBeGreaterThanOrEqual((headerBox?.y ?? 0) + (headerBox?.height ?? 0));
});
