import { test, expect, type Page } from '@playwright/test';
import {
  createSharedCategory,
  openLedger,
  registerSyntheticAccount,
  type SyntheticAccount,
} from './helpers/ledger-accounts';
import { e2eOrigin } from './helpers/e2e-servers';
import { openAppPage } from './helpers/ledger-views';
import {
  backToSettingsIndex,
  openSettingsSection,
  type SettingsSectionName,
} from './helpers/settings';

type Viewport = { width: number; height: number };

/** The phone and desktop sizes the design rules check a page at. */
const viewportsByProject: Readonly<Record<string, ReadonlyArray<Viewport>>> = Object.freeze({
  desktop: [{ width: 1440, height: 900 }],
  mobile: [{ width: 390, height: 844 }],
});

const seededCategoryCount = 14;

const seededRuleCount = 12;

const reachableSections: ReadonlyArray<SettingsSectionName> = [
  '비밀번호 변경',
  '함께 쓰는 카테고리',
  '나의 분류 규칙',
  '소비 패턴 개선 참여',
  '계정 탈퇴',
];

function projectViewports(): ReadonlyArray<Viewport> {
  return viewportsByProject[test.info().project.name] ?? [];
}

/** Neither the page nor the frame's body scrolls: the screen fits; long lists scroll inside. */
async function expectFitsOneScreen(page: Page): Promise<void> {
  const heights = await page.evaluate(() => {
    const body = document.querySelector('.page-body');
    const column = document.querySelector('.main');
    return {
      page: document.documentElement.scrollHeight,
      viewport: innerHeight,
      columnContent: column?.scrollHeight ?? 0,
      columnBox: column?.clientHeight ?? 0,
      bodyContent: body?.scrollHeight ?? 0,
      bodyBox: body?.clientHeight ?? 0,
    };
  });
  expect(heights.page).toBeLessThanOrEqual(heights.viewport + 1);
  expect(heights.bodyContent).toBeLessThanOrEqual(heights.bodyBox + 1);
  expect(heights.columnContent).toBeLessThanOrEqual(heights.columnBox + 1);
}

async function screenshotSettings(page: Page, name: string, viewport: Viewport): Promise<void> {
  await page.screenshot({
    path: `reports/settings-layout/${name}-${viewport.width}x${viewport.height}.png`,
  });
}

async function seedSettingsLists(page: Page, account: SyntheticAccount): Promise<void> {
  for (let i = 0; i < seededCategoryCount; i++)
    await createSharedCategory(page.request, {
      writer: account,
      groupId: account.personalGroupId,
      name: `합성 카테고리 ${i + 1}`,
      baseCategory: '식비',
    });

  for (let i = 0; i < seededRuleCount; i++) {
    const response = await page.request.post(
      `${e2eOrigin()}/api/groups/${account.personalGroupId}/rules`,
      {
        headers: { origin: e2eOrigin(), 'x-csrf-token': account.csrf },
        data: {
          merchantContains: `합성가게${i + 1}`,
          maxAmount: null,
          startHour: null,
          endHour: null,
          category: '카페',
        },
      },
    );
    expect(response.status()).toBe(200);
  }
}

test('settings is an index of grouped rows, each sub-screen fits one screen, and back returns to the index', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '설정시험');
  await seedSettingsLists(page, account);
  await openLedger(page, account.personalGroupId);

  const statusChecked = page.waitForResponse(response =>
    response.url().endsWith('/api/account/email-verification'),
  );
  await openAppPage(page, 'settings');
  await statusChecked;

  for (const group of ['계정', '가계부', '개인정보'])
    await expect(page.getByRole('region', { name: group, exact: true })).toBeVisible();
  // The test server cannot send mail, so the index offers no verification.
  await expect(page.getByRole('button', { name: '이메일 인증', exact: true })).toHaveCount(0);
  await expect(page.locator('.settings-index > :last-child')).toHaveText('계정 탈퇴');
  await expect(page.locator('.settings-danger .settings-row')).toHaveCSS(
    'color',
    'rgb(151, 79, 55)',
  );

  for (const viewport of projectViewports()) {
    await page.setViewportSize(viewport);
    await screenshotSettings(page, 'index', viewport);
    await expectFitsOneScreen(page);
  }

  for (const section of reachableSections) {
    await openSettingsSection(page, section);
    for (const viewport of projectViewports()) {
      await page.setViewportSize(viewport);
      await screenshotSettings(page, section, viewport);
      await expectFitsOneScreen(page);
    }
    await backToSettingsIndex(page);
  }

  await openSettingsSection(page, '계정 탈퇴');
  await page.getByRole('button', { name: '탈퇴 전 삭제 내용 확인', exact: true }).click();
  await expect(page.getByLabel('탈퇴 확인 비밀번호', { exact: true })).toBeVisible();
  for (const viewport of projectViewports()) {
    await page.setViewportSize(viewport);
    await screenshotSettings(page, 'deletion-confirm', viewport);
    await expectFitsOneScreen(page);
  }
});

test('the browser back from a settings sub-screen returns to the index, and leaving settings drops it', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '뒤로시험');
  await openLedger(page, account.personalGroupId);

  await openSettingsSection(page, '비밀번호 변경');
  await page.goBack();
  await expect(page.getByRole('button', { name: '비밀번호 변경', exact: true })).toBeVisible();
  await expect(page.locator('.app.page-settings')).toHaveCount(1);

  await openSettingsSection(page, '나의 분류 규칙');
  await openAppPage(page, 'transactions');
  await openAppPage(page, 'settings');
  await expect(page.getByRole('button', { name: '나의 분류 규칙', exact: true })).toBeVisible();
});

test('settings show email verification when the server can send mail, and keep the row steady on return', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '메일시험');
  let statusChecks = 0;
  await page.route('**/api/account/email-verification', route => {
    statusChecks++;
    return route.fulfill({ json: { available: true, verified: false } });
  });
  await openLedger(page, account.personalGroupId);

  await openSettingsSection(page, '이메일 인증');
  await expect(page.getByRole('button', { name: '인증 메일 요청', exact: true })).toBeVisible();
  const checksBeforeReturn = statusChecks;

  await page.getByRole('button', { name: '설정 목록으로 돌아가기', exact: true }).click();
  const rowTop = await page
    .getByRole('button', { name: '이메일 인증', exact: true })
    .evaluate(row => row.getBoundingClientRect().top);
  await page.waitForTimeout(500);
  await expect(page.getByRole('button', { name: '이메일 인증', exact: true })).toBeVisible();
  expect(
    await page
      .getByRole('button', { name: '이메일 인증', exact: true })
      .evaluate(row => row.getBoundingClientRect().top),
  ).toBe(rowTop);
  expect(statusChecks).toBe(checksBeforeReturn);
});

test('consent and deletion show one line, with the full text one tap away', async ({ page }) => {
  const account = await registerSyntheticAccount(page.request, '안내시험');
  await openLedger(page, account.personalGroupId);

  await openSettingsSection(page, '소비 패턴 개선 참여');
  const consentDetail = page.getByText('다른 사업 활용이나 외부 판매는', { exact: false });
  await expect(consentDetail).toBeHidden();
  await page
    .getByText('이름, 정확한 시각과 가맹점은 공통 패턴에 포함하지 않아요', { exact: true })
    .click();
  await expect(consentDetail).toBeVisible();
  await backToSettingsIndex(page);

  await openSettingsSection(page, '계정 탈퇴');
  const deletionDetail = page.getByText('다른 사람이 작성한 거래는 삭제하지 않습니다.', {
    exact: false,
  });
  await expect(deletionDetail).toBeHidden();
  await page.getByText('공유 가계부의 내 거래도 삭제돼요', { exact: true }).click();
  await expect(deletionDetail).toBeVisible();
});
