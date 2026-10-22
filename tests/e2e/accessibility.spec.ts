import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { z } from 'zod';
import { dashboardSchema } from '../../domain/contracts';
import { extractedRow, routeJevExtraction } from './helpers/jev-extraction';
import { addWidget } from './helpers/ledger-actions';
import { openAppPage, seoulToday, type AppPage } from './helpers/ledger-views';
import {
  createSharedCategory,
  openLedger,
  registerSyntheticAccount,
  seedTransactions,
  type SyntheticAccount,
} from './helpers/ledger-accounts';

const axeRuleTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const minimumTouchTargetPx = 44;
const ledgerPages: ReadonlyArray<AppPage> = [
  'dashboard',
  'transactions',
  'review',
  'share',
  'chat',
  'settings',
];
const diaryThemes = dashboardSchema.shape.theme.options;
// Dark, mid-tone and light-but-saturated picks from the inspector's colour input or a Jev plan.
const widgetKindsMissingFromTemplate = ['예산', '스티커'] as const;
const toolIconColor = 'rgb(52, 58, 48)';
const customWidgetColors = ['#2b2f3a', '#7f8c8d', '#a8b993', '#e05a47'] as const;
// 1280px wide at 200% and 400% zoom (WCAG 1.4.4 and 1.4.10 reflow).
const zoomedViewports = [
  { label: '200%', width: 640, height: 400 },
  { label: '400%', width: 320, height: 256 },
] as const;
const syntheticLinkToken = 'a'.repeat(64);

const contrastMeasurementSchema = z.object({
  contrastRatio: z.number().positive(),
  expectedContrastRatio: z.string().regex(/^[\d.]+:1$/),
});

/** axe leaves very short text ("일", "원") as incomplete; its measured ratio still decides. */
function failsMeasuredContrast(node: { any: ReadonlyArray<{ data: unknown }> }): boolean {
  const measurement = contrastMeasurementSchema.safeParse(node.any[0]?.data);
  if (!measurement.success) return false;
  return measurement.data.contrastRatio < Number.parseFloat(measurement.data.expectedContrastRatio);
}

async function axeViolations(page: Page, screen: string): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(axeRuleTags).analyze();
  const shortTextContrast = results.incomplete
    .filter(check => check.id === 'color-contrast')
    .map(check => ({ ...check, nodes: check.nodes.filter(failsMeasuredContrast) }));
  return [...results.violations, ...shortTextContrast].flatMap(violation =>
    violation.nodes.map(node => {
      const detail = node.any[0]?.message ?? violation.help;
      return `${screen}: ${violation.id} at ${node.target.join(' ')} (${detail})`;
    }),
  );
}

async function undersizedTouchTargets(page: Page, screen: string): Promise<string[]> {
  const undersized = await page.evaluate(minimumPx => {
    const controls = document.querySelectorAll(
      'button, a[href], input:not([type=hidden]), select, textarea, summary',
    );
    return [...controls].flatMap(control => {
      // A checkbox or radio inside its label is tapped through the label.
      const label = control.closest('label');
      const isLabelled =
        label !== null && control.matches('input[type=checkbox], input[type=radio]');
      const target = isLabelled ? label : control;
      const box = target.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return [];
      if (box.width >= minimumPx && box.height >= minimumPx) return [];
      const name = control.getAttribute('aria-label') ?? control.textContent ?? '';
      return [
        `${control.tagName.toLowerCase()} "${name.trim().slice(0, 30)}" ${Math.round(box.width)}x${Math.round(box.height)}`,
      ];
    });
  }, minimumTouchTargetPx);
  return undersized.map(control => `${screen}: ${control}`);
}

async function horizontalOverflow(page: Page, screen: string): Promise<string[]> {
  const widths = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }));
  return widths.content > widths.viewport
    ? [`${screen}: content ${widths.content}px wider than ${widths.viewport}px viewport`]
    : [];
}

async function auditScreen(page: Page, screen: string): Promise<string[]> {
  const isTouch = test.info().project.name === 'mobile';
  return [
    ...(await axeViolations(page, screen)),
    ...(isTouch ? await undersizedTouchTargets(page, screen) : []),
  ];
}

async function auditLedgerPages(page: Page, prefix: string): Promise<string[]> {
  const problems: string[] = [];
  for (const target of ledgerPages) {
    await openAppPage(page, target);
    problems.push(...(await auditScreen(page, `${prefix}${target}`)));
  }
  return problems;
}

async function paintEveryWidget(page: Page, color: string): Promise<void> {
  const editButtons = page.locator('.widget-tools button[aria-label$=" 편집"]');
  const widgetCount = await editButtons.count();
  for (let i = 0; i < widgetCount; i++) {
    await editButtons.nth(i).click();
    await page.locator('.inspector').getByLabel('색감').fill(color);
  }
}

async function auditDiaryDesign(page: Page): Promise<string[]> {
  await openAppPage(page, 'dashboard');
  await expect(page.getByRole('button', { name: '나의 다이어리' }).first()).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.getByRole('button', { name: '다이어리 꾸미기' }).click();
  for (const kindName of widgetKindsMissingFromTemplate) await addWidget(page, kindName);
  const problems = await auditScreen(page, 'diary-design');
  await page.locator('.widget-tools button[aria-label$=" 편집"]').first().click();
  await expect(page.locator('.inspector')).toBeVisible();
  problems.push(...(await auditScreen(page, 'diary-widget-inspector')));
  for (const color of customWidgetColors) {
    await paintEveryWidget(page, color);
    // axe skips non-text contrast (1.4.11); the tool icons sit on their own light buttons.
    await expect(page.locator('.widget-tools svg').first()).toHaveCSS('color', toolIconColor);
    problems.push(...(await axeViolations(page, `diary-widget-color-${color}`)));
  }
  for (const theme of diaryThemes) {
    await page.locator('.app').evaluate((app, name) => {
      const current = [...app.classList].filter(className => className.startsWith('theme-'));
      app.classList.remove(...current);
      app.classList.add(`theme-${name}`);
    }, theme);
    problems.push(...(await axeViolations(page, `diary-theme-${theme}`)));
  }
  return problems;
}

async function auditImport(page: Page): Promise<string[]> {
  const today = seoulToday();
  await routeJevExtraction(page, () => ({
    status: 200,
    transactions: [
      extractedRow({
        issuer: '시험카드',
        merchant: '시험 빵집',
        amount: 6800,
        amountText: '6,800원',
        date: today,
        time: '09:30',
      }),
    ],
  }));
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await expect(page.getByRole('button', { name: '붙여넣기 · 파일' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const problems = await auditScreen(page, 'import-paste');
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  problems.push(...(await auditScreen(page, 'import-manual')));
  await page.getByRole('button', { name: '붙여넣기 · 파일' }).click();
  await page.getByLabel('카드 사용 원문').fill(`시험카드 승인 6,800원 시험 빵집 ${today} 09:30`);
  await page.getByLabel('읽은 뒤 Jev로 분류 제안 받기').uncheck();
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
  const register = page.getByRole('button', { name: '확인한 내역 1건 등록' });
  await expect(register).toBeVisible();
  problems.push(...(await auditScreen(page, 'import-preview')));
  await register.click();
  await expect(page.locator('.banner.success')).toBeVisible();
  problems.push(...(await auditScreen(page, 'import-saved-notice')));
  return problems;
}

async function auditAccountDeletion(page: Page): Promise<string[]> {
  await openAppPage(page, 'settings');
  const panel = page.getByRole('region', { name: '계정 탈퇴' });
  await panel.getByRole('button', { name: '탈퇴 전 삭제 내용 확인' }).click();
  await expect(panel.getByLabel('탈퇴 확인 비밀번호')).toBeVisible();
  return auditScreen(page, 'account-deletion-confirmation');
}

async function auditZoomedLedger(page: Page): Promise<string[]> {
  const problems: string[] = [];
  for (const viewport of zoomedViewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const target of ledgerPages) {
      await openAppPage(page, target);
      problems.push(...(await horizontalOverflow(page, `zoom ${viewport.label} ${target}`)));
    }
    problems.push(...(await auditLedgerPages(page, `zoom ${viewport.label} `)));
  }
  return problems;
}

async function seedLedger(page: Page, account: SyntheticAccount): Promise<void> {
  await createSharedCategory(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    name: '동네 빵집',
    baseCategory: '식비',
  });
  await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: [
      { merchant: '시험 카페', amount: 4500, category: '카페' },
      { merchant: '시험 식당', amount: 12000, category: '식비', classification: 'confirmed' },
    ],
  });
}

test('sign-in, registration and account-link screens meet WCAG 2.2 AA and 44px targets', async ({
  page,
}) => {
  const problems: string[] = [];

  await page.goto('/');
  await expect(page.getByRole('button', { name: '내 가계부 만들기' })).toBeVisible();
  problems.push(...(await auditScreen(page, 'registration')));
  await page.getByRole('button', { name: '이미 계정이 있나요? 로그인' }).click();
  problems.push(...(await auditScreen(page, 'sign-in')));
  await page.getByRole('button', { name: '비밀번호를 잊으셨나요?' }).click();
  problems.push(...(await auditScreen(page, 'password-recovery')));
  await page.goto('about:blank');
  await page.goto(`/#recover=${syntheticLinkToken}`);
  await expect(page.getByRole('heading', { name: '새 비밀번호 설정' })).toBeVisible();
  problems.push(...(await auditScreen(page, 'password-reset')));
  await page.goto('about:blank');
  await page.goto(`/#verify=${syntheticLinkToken}`);
  await expect(page.getByText('이메일 인증을 계속하려면')).toBeVisible();
  problems.push(...(await auditScreen(page, 'email-verification-sign-in')));

  expect(problems).toEqual([]);
});

test('ledger, diary, import and deletion screens meet WCAG 2.2 AA, 44px targets and reflow', async ({
  page,
}) => {
  test.setTimeout(240000);
  const account = await registerSyntheticAccount(page.request, '접근성 시험');
  await openLedger(page, account.personalGroupId);
  const problems = await auditLedgerPages(page, 'empty ');

  await seedLedger(page, account);
  await page.reload();
  await openLedger(page, account.personalGroupId);
  await openAppPage(page, 'settings');
  await expect(page.locator('.group-category-row')).toHaveCount(1);
  problems.push(...(await auditLedgerPages(page, '')));
  problems.push(...(await auditDiaryDesign(page)));

  await page.reload();
  await openLedger(page, account.personalGroupId);
  problems.push(...(await auditImport(page)));
  problems.push(...(await auditAccountDeletion(page)));
  if (test.info().project.name === 'desktop') problems.push(...(await auditZoomedLedger(page)));

  expect(problems).toEqual([]);
});
