import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { submitRegistration } from './helpers/registration';
import { currentE2eSlot, e2eSlotApiPort } from './helpers/e2e-servers';

const privacyPolicyUrl = '/privacy';

const policyPagePaths = ['/privacy', '/account-deletion'] as const;

const readingViewports = [
  { width: 390, height: 844 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
] as const;

const policyTypeFloorPx = 13;

const axeRuleTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

test('sign-up and settings link to the public privacy policy', async ({ page }, info) => {
  await page.goto('/');
  const policyLink = page.getByRole('link', { name: '개인정보 처리방침', exact: true });
  await expect(policyLink).toHaveAttribute('href', privacyPolicyUrl);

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
    const apiOrigin = `http://127.0.0.1:${e2eSlotApiPort(currentE2eSlot())}`;

    for (const viewport of readingViewports) {
      await page.setViewportSize(viewport);
      await page.goto(`${apiOrigin}${path}`);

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

      const results = await new AxeBuilder({ page }).withTags(axeRuleTags).analyze();
      expect(results.violations.map(violation => `${viewport.width}px ${violation.id}`)).toEqual(
        [],
      );
    }
  });
}
