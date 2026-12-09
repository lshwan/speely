import { agreeToCategorySuggestions, showSignUp } from './helpers/registration';
import { test, expect, type Page } from '@playwright/test';
import { e2eDatabasePath, e2eOrigin } from './helpers/e2e-servers';
import { routeDesignGuard, stubDesignModel } from './helpers/design-model';
import { recordUnavailableLedgerScreens } from './helpers/ledger-accounts';
import { showMoreFields } from './helpers/ledger-actions';
import { backToSettingsIndex } from './helpers/settings';
import {
  expectLedgerViews,
  newDiaryWidgets,
  recordedRow,
  refundRow,
  seoulToday,
} from './helpers/ledger-views';
import { importTransactions, listTransactions } from '../../server/ledger/service';
import { accountIdSchema, ledgerIdSchema } from '../../server/ids';
import { addLedger, createInvite, joinLedger } from '../../server/groups/service';
import { listDashboards } from '../../server/diary/service';
import { dashboardSchema } from '../../domain/contracts';
import { setPatternConsent } from '../../server/account/service';

// UI suites share one loopback address. Honor the production rate limit instead
// of disabling it for tests; each scenario starts with a bounded request budget.
test.beforeEach(async ({ request }, info) => {
  const response = await request.get('/api/health');
  const remaining = Number(response.headers()['x-ratelimit-remaining']);
  // This two-account scenario made 68 requests in the captured failure trace.
  const required = info.title.startsWith('shared categories rename') ? 90 : 60;

  if (Number.isFinite(remaining) && remaining < required) {
    const seconds = Number(response.headers()['x-ratelimit-reset']);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60)
      throw new Error('Unexpected rate-limit reset header');
    info.setTimeout(info.timeout + (seconds + 1) * 1000);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
  }
});

async function signup(page: Page, name = '테스터') {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill(name);
  await page.getByLabel('이메일', { exact: true }).fill(`test-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await agreeToCategorySuggestions(page);
  const registration = page.waitForResponse(
    response =>
      response.url().endsWith('/api/auth/register') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  const response = await registration;

  if (response.status() === 429) {
    // Registrations have their own stricter limit. Synthetic users share one IP.
    const seconds = Number(response.headers()['retry-after']);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60)
      throw new Error('Unexpected registration retry header');
    test.info().setTimeout(test.info().timeout + (seconds + 1) * 1000);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
    await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  }

  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
}

test('manual purchase persists, totals match, and dashboard style round-trips', async ({
  page,
}) => {
  await signup(page);
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('테스트카페');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('5500');
  await page.getByRole('combobox', { name: '카테고리', exact: true }).selectOption('카페');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.big-money')).toContainText('5,500');
  const cafe = [
    recordedRow('테스터', { merchant: '테스트카페', amountWon: 5500, category: '카페' }),
  ];
  await expectLedgerViews(page, { state: { rows: cafe }, viewer: '테스터' });
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page.getByRole('radio', { name: '복숭아 다이어리', exact: true }).check();
  await page.getByRole('radio', { name: '손글씨 느낌', exact: true }).check();
  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('저장');
  await page.reload();
  await expect(page.locator('.app')).toHaveClass(/theme-peach/);
  await expect(page.locator('.diary-grid')).toHaveClass(/font-hand/);
  await expect(page.locator('.big-money')).toContainText('5,500');
  await expectLedgerViews(page, { state: { rows: cafe }, viewer: '테스터' });
  await page.screenshot({
    path: `reports/dashboard-${test.info().project.name}.png`,
    fullPage: true,
  });
  await page.getByRole('button', { name: '소비 내역', exact: true }).click();
  await expect(page.locator('.transaction-detail strong')).toHaveText('테스트카페');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `reports/ui-${test.info().project.name}.png`, fullPage: true });
});

test('sharing invite joins a second account without exposing the first personal dashboard', async ({
  page,
  browser,
}) => {
  await signup(page);
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page.getByRole('radio', { name: '초록의 여유', exact: true }).check();
  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  await page.getByRole('button', { name: '초대 코드 만들기' }).click();
  const token = await page.locator('input[readonly]').inputValue();

  const secondContext = await browser.newContext({ baseURL: e2eOrigin() });
  const second = await secondContext.newPage();

  await signup(second);
  await second.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  await second.getByRole('button', { name: '초대 코드로 참여', exact: true }).click();
  await second.getByLabel('초대 코드', { exact: true }).fill(token);
  await second.getByRole('button', { name: '함께 쓰기 시작' }).click();
  await expect(second.getByRole('status')).toContainText('참여했어요');
  // The second user's selected personal dashboard must not inherit the first user's theme.
  await expect(second.locator('.app')).toHaveClass(/theme-paper/);
  await secondContext.close();
});

test('sharing shows a member list failure instead of an unhandled rejection', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  let failMembers = false;

  await page.route('**/api/groups/*/members', async route => {
    if (!failMembers) return route.continue();
    await route.fulfill({ status: 500, json: { error: '멤버 목록 시험 실패' } });
  });

  await signup(page);
  failMembers = true;

  const membersFailed = page.waitForResponse(
    response => response.url().endsWith('/members') && response.status() === 500,
  );
  await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  await membersFailed;

  await expect(page.locator('.banner.error')).toContainText('멤버 목록 시험 실패');
  await expect(page.getByRole('list', { name: '이번 달 소비한 사람' })).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test('importing a purchase preserves unsaved diary edits', async ({ page }) => {
  await signup(page);
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page.getByRole('radio', { name: '초록의 여유', exact: true }).check();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('편집중카페');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('3000');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.app')).toHaveClass(/theme-sage/);
  await expect(page.getByRole('button', { name: '변경 저장', exact: true })).toBeVisible();
  await expect(page.locator('.big-money')).toContainText('3,000');
  await expectLedgerViews(page, {
    state: {
      rows: [recordedRow('테스터', { merchant: '편집중카페', amountWon: 3000, category: '식비' })],
    },
    viewer: '테스터',
  });
  await expect(page.locator('.app')).toHaveClass(/theme-sage/);
  await expect(page.getByRole('button', { name: '변경 저장', exact: true })).toBeVisible();
});

test('personal category rules can be created and deleted', async ({ page }, info) => {
  await signup(page);
  await page
    .getByRole('button', {
      name: info.project.name === 'mobile' ? '설정 열기' : '설정',
      exact: true,
    })
    .click();
  await page.getByRole('button', { name: '나의 분류 규칙', exact: true }).click();
  await page.getByRole('textbox', { name: '가맹점에 포함된 말', exact: true }).fill('테스트카페');
  await page.getByRole('combobox', { name: '분류', exact: true }).selectOption('카페');
  await page.getByRole('button', { name: '분류 규칙 추가', exact: true }).click();
  await expect(page.locator('.rule-row')).toContainText('테스트카페');
  await page.locator('.rule-row').getByRole('button', { name: '삭제', exact: true }).click();
  await expect(page.locator('.rule-row')).toHaveCount(0);
});

test('shared member, merchant and custom date filters persist with exact totals', async ({
  page,
  browser,
}, info) => {
  async function purchase(target: Page, merchant: string, amount: string, date: string) {
    await target.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await target.getByRole('button', { name: '직접 기록', exact: true }).click();
    await target.getByLabel('어디에서', { exact: true }).fill(merchant);
    await target.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
    await target.getByLabel('금액', { exact: true }).fill(amount);
    await target.getByLabel('날짜', { exact: true }).fill(date);
    await target.getByRole('button', { name: '기록 저장', exact: true }).click();
    await expect(target.getByRole('dialog')).toHaveCount(0);
  }

  await signup(page);
  const sharedGroup = (await (await page.request.get('/api/me')).json()).groups[0].id;
  await purchase(page, '내카페', '3000', '2026-09-08');
  await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  await page.getByRole('button', { name: '초대 코드 만들기' }).click();
  const token = await page.locator('input[readonly]').inputValue();
  const secondContext = await browser.newContext({ baseURL: e2eOrigin() });

  try {
    const second = await secondContext.newPage();
    await signup(second, '공유 테스터');
    const secondId = (await (await second.request.get('/api/me')).json()).user.id;
    await second.getByRole('button', { name: '함께 쓰기', exact: true }).click();
    await second.getByRole('button', { name: '초대 코드로 참여', exact: true }).click();
    await second.getByLabel('초대 코드', { exact: true }).fill(token);
    await second.getByRole('button', { name: '함께 쓰기 시작' }).click();
    await expect(second.getByRole('status')).toContainText('참여했어요');
    await second
      .getByRole('combobox', {
        name: info.project.name === 'mobile' ? '모바일 가계부 선택' : '가계부 선택',
        exact: true,
      })
      .selectOption(sharedGroup);
    await second.getByRole('button', { name: '나의 다이어리', exact: true }).click();
    await expect(
      second.getByRole('button', { name: '소비 가져오기', exact: true }).first(),
    ).toBeVisible();
    await purchase(second, '공유카페', '9000', '2026-09-08');
    await purchase(second, '공유마트', '12000', '2026-09-08');
    await purchase(second, '공유카페', '5000', '2026-09-07');

    const sharedRows = [
      recordedRow('테스터', {
        merchant: '내카페',
        amountWon: 3000,
        category: '식비',
        date: '2026-09-08',
      }),
      recordedRow('공유 테스터', {
        merchant: '공유카페',
        amountWon: 9000,
        category: '식비',
        date: '2026-09-08',
      }),
      recordedRow('공유 테스터', {
        merchant: '공유마트',
        amountWon: 12000,
        category: '식비',
        date: '2026-09-08',
      }),
      recordedRow('공유 테스터', {
        merchant: '공유카페',
        amountWon: 5000,
        category: '식비',
        date: '2026-09-07',
      }),
    ];

    await expectLedgerViews(second, { state: { rows: sharedRows }, viewer: '공유 테스터' });
    await page.reload();
    await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
    await page
      .locator('.widget-total')
      .getByRole('button', { name: '이번 달, 우리의 소비 편집', exact: true })
      .click();
    const editor = page.locator('.inspector');
    await editor.getByRole('combobox', { name: '소비 기간', exact: true }).selectOption('all');
    await expect(page.locator('.big-money')).toContainText('29,000');
    await editor.getByRole('combobox', { name: '기록한 사람', exact: true }).selectOption(secondId);
    await expect(page.locator('.big-money')).toContainText('26,000');
    await editor.getByLabel('가맹점에 포함된 말', { exact: true }).fill('공유카페');
    await expect(page.locator('.big-money')).toContainText('14,000');
    await editor.getByRole('combobox', { name: '소비 기간', exact: true }).selectOption('custom');
    // Set a broad upper bound before selecting the fixed fixture range.
    await editor.getByLabel('종료일', { exact: true }).fill('2099-12-31');
    await editor.getByLabel('시작일', { exact: true }).fill('2026-09-08');
    await editor.getByLabel('종료일', { exact: true }).fill('2026-09-08');
    await expect(page.locator('.big-money')).toContainText('9,000');
    await editor.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
    await page.getByRole('button', { name: '변경 저장', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('저장');
    await page.reload();
    await expect(page.locator('.big-money')).toContainText('9,000');

    await expectLedgerViews(page, {
      state: {
        rows: sharedRows,
        widgets: [
          {
            kind: 'total',
            title: '이번 달, 우리의 소비',
            filter: {
              period: { from: '2026-09-08', to: '2026-09-08' },
              recorder: '공유 테스터',
              merchant: '공유카페',
            },
          },
          ...newDiaryWidgets.slice(1),
        ],
      },
      viewer: '테스터',
    });

    await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
    await page
      .locator('.widget-total')
      .getByRole('button', { name: '이번 달, 우리의 소비 편집', exact: true })
      .click();
    await expect(editor.getByRole('combobox', { name: '기록한 사람', exact: true })).toHaveValue(
      secondId,
    );
    await expect(editor.getByLabel('시작일', { exact: true })).toHaveValue('2026-09-08');
    await expect(editor.getByLabel('가맹점에 포함된 말', { exact: true })).toHaveValue('공유카페');
  } finally {
    await secondContext.close();
  }
});

test('lost dashboard response retries one document and preserves edits made while saving', async ({
  page,
}) => {
  await signup(page);
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page.getByRole('radio', { name: '복숭아 다이어리', exact: true }).check();

  let committed!: () => void;
  const serverCommitted = new Promise<void>(resolve => {
    committed = resolve;
  });

  let release!: () => void;
  const releaseResponse = new Promise<void>(resolve => {
    release = resolve;
  });

  let dropped = false;

  await page.route('**/api/groups/*/dashboards/*', async route => {
    if (route.request().method() !== 'PUT' || dropped) return route.continue();
    dropped = true;

    const response = await route.fetch();
    expect(response.status()).toBe(200);

    committed();
    await releaseResponse;
    await route.abort('failed');
  });

  try {
    await page.getByRole('button', { name: '변경 저장', exact: true }).click();
    await serverCommitted;
    await page.getByRole('radio', { name: '초록의 여유', exact: true }).check();
    release();
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByRole('button', { name: '변경 저장', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('한 번 더 저장');
    await expect(page.locator('.app')).toHaveClass(/theme-sage/);
    await expect(page.getByRole('button', { name: '변경 저장', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: '변경 저장', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('다이어리를 저장했어요');
    const me = await (await page.request.get('/api/me')).json();
    const dashboards = await (
      await page.request.get(`/api/groups/${me.groups[0].id}/dashboards`)
    ).json();

    expect(dashboards).toHaveLength(1);
    expect(dashboards[0].revision).toBe(2);

    await page.reload();
    await expect(page.locator('.app')).toHaveClass(/theme-sage/);
  } finally {
    release();
  }
});

test('transaction response lost after commit can be retried without double counting', async ({
  page,
}) => {
  await signup(page);
  let dropped = false;

  await page.route('**/api/groups/*/transactions', async route => {
    if (route.request().method() !== 'POST' || dropped) return route.continue();

    dropped = true;
    const response = await route.fetch();
    expect(response.status()).toBe(200);

    await route.abort('failed');
  });

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('응답유실카페');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('7300');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();

  const sealed = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('speely-import-outbox', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    try {
      const rows = await new Promise<Array<{ ciphertext: ArrayBuffer }>>((resolve, reject) => {
        const request = db.transaction('requests').objectStore('requests').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });

      const keys = await new Promise<CryptoKey[]>((resolve, reject) => {
        const request = db.transaction('keys').objectStore('keys').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });

      return {
        count: rows.length,
        plaintext:
          JSON.stringify(rows) + rows.map(row => new TextDecoder().decode(row.ciphertext)).join(''),
        extractable: keys.some(key => key.extractable),
      };
    } finally {
      db.close();
    }
  });

  expect(sealed.count).toBe(1);
  expect(sealed.plaintext).not.toContain('응답유실카페');
  expect(sealed.extractable).toBe(false);

  await page.reload();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await expect(page.getByRole('region', { name: '보관된 등록 요청' })).toContainText(
    '응답유실카페',
  );
  await page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.big-money')).toContainText('7,300');
  const retried = [
    recordedRow('테스터', { merchant: '응답유실카페', amountWon: 7300, category: '식비' }),
  ];
  await expectLedgerViews(page, { state: { rows: retried }, viewer: '테스터' });

  await page.reload();
  await expect(page.locator('.big-money')).toContainText('7,300');
  await expectLedgerViews(page, { state: { rows: retried }, viewer: '테스터' });

  await page.getByRole('button', { name: '소비 내역', exact: true }).click();
  await expect(page.locator('.transaction')).toHaveCount(1);
});

test('a rejected dashboard can be corrected and saved without replaying invalid data', async ({
  page,
}) => {
  await signup(page);
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page
    .locator('.widget-total')
    .getByRole('button', { name: '이번 달, 우리의 소비 편집', exact: true })
    .click();
  await page.locator('.inspector').getByLabel('제목', { exact: true }).fill('');
  await page.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.locator('.widget-total').getByRole('button', { name: '편집', exact: true }).click();
  await page.locator('.inspector').getByLabel('제목', { exact: true }).fill('고친 합계');
  await page.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('다이어리를 저장했어요');

  await page.reload();
  await expect(page.locator('.widget-total h2')).toHaveText('고친 합계');
});

test('linked partial refunds use the purchase category and reject excess without losing corrections', async ({
  page,
}) => {
  await signup(page);

  async function openManual() {
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  }

  await openManual();
  await page.getByLabel('어디에서', { exact: true }).fill('환불시험카페');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('10000');
  await page.getByRole('combobox', { name: '카테고리', exact: true }).selectOption('카페');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.locator('.big-money')).toContainText('10,000');
  const me = await (await page.request.get('/api/me')).json();
  const endpoint = `/api/groups/${me.groups[0].id}/transactions`;
  const original = (await (await page.request.get(endpoint)).json())[0];

  async function fillRefund(amount: string) {
    await openManual();
    await page.getByLabel('어디에서', { exact: true }).fill('환불시험카페');
    await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
    await page.getByLabel('금액', { exact: true }).fill(amount);
    await showMoreFields(page);
    await page.getByRole('combobox', { name: '거래 종류', exact: true }).selectOption('refund');
    await page
      .getByRole('combobox', { name: '원 결제 연결', exact: true })
      .selectOption(original.id);
    await expect(page.getByRole('combobox', { name: '카테고리', exact: true })).toHaveValue('카페');
  }

  await fillRefund('3000');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.locator('.big-money')).toContainText('7,000');
  await fillRefund('8000');
  await expect(
    page.getByRole('combobox', { name: '원 결제 연결', exact: true }).locator('option:checked'),
  ).toContainText('남은 7,000원');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('초과');
  await page.getByLabel('금액', { exact: true }).fill('7000');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const rows = await (await page.request.get(endpoint)).json();
  expect(rows).toHaveLength(3);
  expect(
    rows.filter((row: { refundOf: string | null }) => row.refundOf === original.id),
  ).toHaveLength(2);

  await page.reload();
  await expect(page.locator('.big-money')).toHaveText('0원');
  const purchase = recordedRow('테스터', {
    merchant: '환불시험카페',
    amountWon: 10000,
    category: '카페',
  });
  await expectLedgerViews(page, {
    state: {
      rows: [
        purchase,
        refundRow(purchase, { amountWon: 3000 }),
        refundRow(purchase, { amountWon: 7000 }),
      ],
    },
    viewer: '테스터',
  });
});

test('late generated design preserves manual edits until the user reviews and applies it', async ({
  page,
}) => {
  await signup(page);
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();

  let release!: () => void;
  const ready = new Promise<void>(resolve => {
    release = resolve;
  });

  let requested!: () => void;
  const started = new Promise<void>(resolve => {
    requested = resolve;
  });

  // A scripted model and a held guard reply exercise UI concurrency, not model quality.
  await stubDesignModel(page, [
    { actions: [{ op: 'setTheme', index: null, value: 'peach', widget: null }] },
  ]);

  await routeDesignGuard(page, async check => {
    if (check === 'guard') {
      requested();
      await ready;
    }

    return { status: 200 };
  });

  try {
    await page
      .getByRole('textbox', { name: '원하는 다이어리 디자인', exact: true })
      .fill('복숭아로 바꿔 줘');

    await page.getByRole('button', { name: '디자인 생성', exact: true }).click();
    await started;

    await page.getByRole('radio', { name: '초록의 여유', exact: true }).check();
    release();

    const review = page.getByRole('region', { name: '생성 디자인 검토', exact: true });

    await expect(review).toBeVisible();
    await expect(page.locator('.app')).toHaveClass(/theme-sage/);

    await review.getByText('생성 디자인 미리보기', { exact: true }).click();
    await expect(review.locator('.preview-card')).toHaveCount(5);
    await expect(review).toContainText('복숭아 다이어리');
    await review.getByRole('button', { name: '생성 결과로 바꾸기', exact: true }).click();

    await expect(review).toHaveCount(0);
    await expect(page.locator('.app')).toHaveClass(/theme-peach/);

    await page.getByRole('button', { name: '변경 저장', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('저장');

    await page.reload();
    await expect(page.locator('.app')).toHaveClass(/theme-peach/);
  } finally {
    release();
  }
});

test('duplicate review preserves input and distinguishes same from separate payments', async ({
  page,
}) => {
  await signup(page);

  async function record() {
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await page.getByRole('button', { name: '직접 기록', exact: true }).click();
    await page.getByLabel('어디에서', { exact: true }).fill('중복확인카페');
    await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
    await page.getByLabel('금액', { exact: true }).fill('5100');
    await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  }

  await record();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await record();
  await expect(page.getByRole('heading', { name: '같은 결제인지 확인하세요' })).toBeVisible();
  await page.getByRole('button', { name: '입력으로 돌아가기' }).click();
  await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('중복확인카페');
  await expect(page.getByLabel('금액', { exact: true })).toHaveValue('5,100');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  const choices = page.getByRole('radiogroup', { name: '중복 처리', exact: true });
  await choices
    .getByRole('radio', { name: '같은 결제 · 중복확인카페 (기존 기록)', exact: true })
    .check();
  await page.getByRole('button', { name: '중복 확인 후 저장' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.big-money')).toContainText('5,100');
  await record();
  await page
    .getByRole('radiogroup', { name: '중복 처리', exact: true })
    .getByRole('radio', { name: '별도 결제 · 새로 기록', exact: true })
    .check();
  await page.getByRole('button', { name: '중복 확인 후 저장' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.big-money')).toContainText('10,200');
  await page.reload();
  await expect(page.locator('.big-money')).toContainText('10,200');
  const payment = recordedRow('테스터', {
    merchant: '중복확인카페',
    amountWon: 5100,
    category: '식비',
  });
  await expectLedgerViews(page, { state: { rows: [payment, payment] }, viewer: '테스터' });
  await page.getByRole('button', { name: '소비 내역', exact: true }).click();
  await expect(page.locator('.transaction-detail strong')).toHaveCount(2);
});

test('chat ignores Enter while waiting and explains the diary widget limit', async ({ page }) => {
  await signup(page);

  let release!: () => void;
  const ready = new Promise<void>(resolve => {
    release = resolve;
  });

  let started!: () => void;
  const requested = new Promise<void>(resolve => {
    started = resolve;
  });
  let requests = 0;

  // Deterministic response tests controls and limits; real model quality is a separate E2E.
  await page.route('**/api/groups/*/chat', async route => {
    requests++;
    started();
    await ready;

    await route.fulfill({
      json: {
        text: '전체 소비 0원',
        widget: {
          id: crypto.randomUUID(),
          kind: 'total',
          title: '채팅 합계',
          query: { period: 'all', ownerId: null, category: null, merchant: null },
          width: 'half',
          color: '#ffffff',
          rotation: 0,
          content: '',
          budget: null,
        },
      },
    });
  });

  try {
    await page.getByRole('button', { name: '소비 이야기', exact: true }).click();

    if (test.info().project.name === 'mobile') {
      const field = await page
        .getByRole('textbox', { name: '소비 질문', exact: true })
        .boundingBox();
      const navigation = await page.locator('.sidebar').boundingBox();
      if (!field || !navigation) throw new Error('The question field or sidebar is not laid out.');
      expect(field.y + field.height).toBeLessThanOrEqual(navigation.y);
    }

    await page.getByRole('textbox', { name: '소비 질문', exact: true }).fill('전체 소비');

    await page.getByRole('button', { name: '질문 보내기', exact: true }).click();
    await requested;

    await page.getByRole('textbox', { name: '소비 질문', exact: true }).fill('중복 질문');
    await page.getByRole('textbox', { name: '소비 질문', exact: true }).press('Enter');
    await expect(page.locator('.message.user')).toHaveCount(1);

    expect(requests).toBe(1);
    release();

    await page.getByRole('button', { name: '다이어리에 담기', exact: true }).click();
    await expect(page.locator('.widget')).toHaveCount(6);
    await expect(page.getByRole('status')).toContainText('변경 저장');
    await page.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
    for (let i = 0; i < 18; i++)
      await page.getByRole('combobox', { name: '요소 추가', exact: true }).selectOption('note');
    await expect(page.locator('.widget')).toHaveCount(24);
    await page.getByRole('button', { name: '소비 이야기', exact: true }).click();
    await page.getByRole('textbox', { name: '소비 질문', exact: true }).fill('전체 소비');
    await page.getByRole('button', { name: '질문 보내기', exact: true }).click();
    await expect(page.getByRole('button', { name: '다이어리에 담기', exact: true })).toBeDisabled();
    await expect(page.locator('.chat-panel').getByRole('status')).toContainText('24개');
  } finally {
    release();
  }
});

test('encrypted outbox binds owner and group, rejects stale writers and detects ciphertext tampering', async ({
  page,
}) => {
  await signup(page);

  const checked = await page.evaluate(async () => {
    const outbox = await import('/app/offline/import-outbox.ts' as string);

    const ownerId = crypto.randomUUID(),
      groupId = crypto.randomUUID();

    const payload = {
      transactions: [
        {
          clientId: crypto.randomUUID(),
          merchant: 'PRIVATE_TEST',
          issuer: '삼성',
          amount: 5100,
          currency: 'KRW',
          date: '2026-09-08',
          time: null,
          kind: 'purchase',
          installments: 1,
          category: '카페',
          classification: 'confirmed',
          source: 'manual',
          sourceKey: null,
          refundOf: null,
        },
      ],
      resolutions: [],
      captureId: null,
    };

    const original = {
      id: crypto.randomUUID(),
      ownerId,
      groupId,
      revision: 0,
      createdAt: Date.now(),
      payload,
    };
    const saved = await outbox.savePendingImport(original);
    const anotherOwner = await outbox.listPendingImports(crypto.randomUUID(), groupId);
    const anotherGroup = await outbox.listPendingImports(ownerId, crypto.randomUUID());

    let staleWrite = false,
      staleDelete = false;

    try {
      await outbox.savePendingImport(original);
    } catch {
      staleWrite = true;
    }

    try {
      await outbox.removePendingImport(original);
    } catch {
      staleDelete = true;
    }

    const before = await outbox.listPendingImports(ownerId, groupId);

    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('speely-import-outbox', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('requests', 'readwrite');
        const records = tx.objectStore('requests');
        const get = records.get(saved.id);

        get.onsuccess = () => {
          const record = get.result;
          const bytes = new Uint8Array(record.ciphertext);
          bytes[0] ^= 1;
          records.put({ ...record, ciphertext: bytes.buffer });
        };

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }

    let tamper = false;

    try {
      await outbox.listPendingImports(ownerId, groupId);
    } catch {
      tamper = true;
    }

    return {
      anotherOwner: anotherOwner.length,
      anotherGroup: anotherGroup.length,
      staleWrite,
      staleDelete,
      before: before.length,
      tamper,
    };
  });

  expect(checked).toEqual({
    anotherOwner: 0,
    anotherGroup: 0,
    staleWrite: true,
    staleDelete: true,
    before: 1,
    tamper: true,
  });
});

test('community pattern hint comes from consented DB contributions and needs explicit review', async ({
  page,
}) => {
  await signup(page);
  const { Store } = await import('../../server/store');

  const store = await Store.openSqlite(e2eDatabasePath());
  const donors: string[] = [];

  try {
    const me = await page.evaluate(async () => await (await fetch('/api/me')).json());

    const base = {
      merchant: '공통패턴시험점',
      issuer: '삼성',
      amount: 345600,
      currency: 'KRW' as const,
      date: '2026-09-08',
      time: '12:00',
      kind: 'purchase' as const,
      installments: 1,
      category: '카페' as const,
      classification: 'confirmed' as const,
      source: 'paste' as const,
      sourceKey: null,
      refundOf: null,
    };

    for (let i = 0; i < 10; i++) {
      const id = accountIdSchema.parse(crypto.randomUUID());
      donors.push(id);

      await store.db
        .prepare('INSERT INTO users VALUES(?,?,?,?)')
        .run(id, `${id}@example.test`, '합성 패턴 기여자', 'unused');

      const group = ledgerIdSchema.parse((await addLedger(store, id, '시험 기여 원장')).id);
      await setPatternConsent(store, id, true);

      await importTransactions(store, {
        accountId: id,
        ledgerId: group,
        transactions: [{ ...base, clientId: crypto.randomUUID() }],
      });
    }

    // Hints depend only on amount and hour bands; today's date puts the confirmed row in this month's diary.
    const target = (
      await importTransactions(store, {
        accountId: me.user.id,
        ledgerId: me.groups[0].id,
        transactions: [
          {
            ...base,
            clientId: crypto.randomUUID(),
            date: seoulToday(),
            category: '기타',
            classification: 'suggested',
          },
        ],
      })
    )[0].transaction;
    await page.reload();
    await page.getByRole('button', { name: /^분류 확인(?: \d+)?$/ }).click();
    await expect(
      page.getByText('비슷한 금액·시간대의 공통 패턴 제안:', { exact: false }),
    ).toBeVisible();
    await expect(page.getByRole('combobox', { name: '공통패턴시험점 분류' })).toHaveValue('기타');
    await page.getByRole('button', { name: '카페 제안 선택', exact: true }).click();
    await expect(page.getByRole('combobox', { name: '공통패턴시험점 분류' })).toHaveValue('카페');
    expect((await listTransactions(store, me.user.id, me.groups[0].id))[0].category).toBe('기타');
    await page.getByRole('button', { name: '공통패턴시험점 확인', exact: true }).click();
    await expect(page.getByRole('heading', { name: '모두 확인했어요' })).toBeVisible();
    expect(
      (await listTransactions(store, me.user.id, me.groups[0].id)).find(
        transaction => transaction.id === target.id,
      )?.classification,
    ).toBe('confirmed');
    expect(
      (await listTransactions(store, me.user.id, me.groups[0].id)).find(
        transaction => transaction.id === target.id,
      )?.category,
    ).toBe('카페');
    await expectLedgerViews(page, {
      state: {
        rows: [
          {
            ...recordedRow('테스터', {
              merchant: '공통패턴시험점',
              amountWon: 345600,
              category: '카페',
            }),
            cardHolder: '미확인',
            spender: '미확인',
          },
        ],
      },
      viewer: '테스터',
    });
  } finally {
    for (const donor of donors) await setPatternConsent(store, donor, false);
    await store.close();
  }
});

test('card holder and spender can differ from recorder and their dashboard filters persist', async ({
  page,
}) => {
  await signup(page);

  const { Store } = await import('../../server/store');
  const store = await Store.openSqlite(e2eDatabasePath());

  try {
    const me = await page.evaluate(async () => await (await fetch('/api/me')).json());

    const spouse = crypto.randomUUID();
    await store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(spouse, `${spouse}@example.test`, '배우자', 'unused');

    await joinLedger(store, spouse, (await createInvite(store, me.user.id, me.groups[0].id)).token);
    await page.reload();
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await page.getByRole('button', { name: '직접 기록', exact: true }).click();
    await page.getByLabel('어디에서', { exact: true }).fill('소비자구분카페');
    await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
    await page.getByLabel('금액', { exact: true }).fill('9000');
    await showMoreFields(page);
    await page.getByRole('combobox', { name: '카드 소유자', exact: true }).selectOption(me.user.id);
    await page.getByRole('combobox', { name: '실제 소비자', exact: true }).selectOption(spouse);
    await page.getByRole('button', { name: '기록 저장', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    let saved = (await listTransactions(store, me.user.id, me.groups[0].id))[0];
    expect(saved).toMatchObject({
      ownerId: me.user.id,
      payerId: me.user.id,
      consumerId: spouse,
      amount: 9000,
    });
    const spent = recordedRow('테스터', {
      merchant: '소비자구분카페',
      amountWon: 9000,
      category: '식비',
    });
    await expectLedgerViews(page, {
      state: { rows: [{ ...spent, spender: '배우자' }] },
      viewer: '테스터',
    });

    await page.getByRole('button', { name: '소비 내역', exact: true }).click();
    await page.getByLabel('소비자구분카페 사람 정보 수정', { exact: true }).click();
    await page
      .getByRole('combobox', { name: '소비자구분카페 실제 소비자', exact: true })
      .selectOption(me.user.id);
    await page.getByRole('button', { name: '사람 정보 저장', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('사람 정보를 저장');

    saved = (await listTransactions(store, me.user.id, me.groups[0].id))[0];
    expect(saved.consumerId).toBe(me.user.id);
    expect(saved.classification).toBe('confirmed');

    await page.getByRole('button', { name: '나의 다이어리', exact: true }).click();
    await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
    await page
      .locator('.widget-total')
      .getByRole('button', { name: '이번 달, 우리의 소비 편집', exact: true })
      .click();
    const editor = page.locator('.inspector');
    await editor
      .getByRole('combobox', { name: '조회할 실제 소비자', exact: true })
      .selectOption(spouse);
    await expect(page.locator('.big-money')).toContainText('0');
    await editor
      .getByRole('combobox', { name: '조회할 실제 소비자', exact: true })
      .selectOption(me.user.id);
    await editor
      .getByRole('combobox', { name: '조회할 카드 소유자', exact: true })
      .selectOption(me.user.id);
    await expect(page.locator('.big-money')).toContainText('9,000');

    await editor.getByRole('button', { name: '꾸민 다이어리 저장', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('저장');

    await page.reload();
    await expect(page.locator('.big-money')).toContainText('9,000');
    await expectLedgerViews(page, {
      state: {
        rows: [spent],
        widgets: [
          {
            kind: 'total',
            title: '이번 달, 우리의 소비',
            filter: { cardHolder: '테스터', spender: '테스터' },
          },
          ...newDiaryWidgets.slice(1),
        ],
      },
      viewer: '테스터',
    });

    const doc = dashboardSchema.parse(
      (await listDashboards(store, me.user.id, me.groups[0].id))[0].document,
    );
    expect(doc.widgets.find(widget => widget.kind === 'total')?.query).toMatchObject({
      payerId: me.user.id,
      consumerId: me.user.id,
    });
  } finally {
    await store.close();
  }
});

test('cancelled sharing code cannot join and a replacement code still works', async ({
  page,
  browser,
}) => {
  await signup(page);
  await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  await page.getByRole('button', { name: '초대 코드 만들기', exact: true }).click();
  const old = await page.locator('input[readonly]').inputValue();
  await page.getByRole('button', { name: '초대 코드 취소', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('초대 코드를 취소');
  await expect(page.locator('input[readonly]')).toHaveCount(0);
  const context = await browser.newContext({ baseURL: e2eOrigin() });

  try {
    const guest = await context.newPage();
    await signup(guest);

    await guest.getByRole('button', { name: '함께 쓰기', exact: true }).click();
    await guest.getByRole('button', { name: '초대 코드로 참여', exact: true }).click();
    await guest.getByLabel('초대 코드', { exact: true }).fill(old);
    await guest.getByRole('button', { name: '함께 쓰기 시작', exact: true }).click();
    await expect(guest.getByRole('alert')).toContainText('취소된 초대 코드예요.');
    await expect(guest.locator('.member-row')).toHaveCount(1);
    await page.getByRole('button', { name: '초대 코드 만들기', exact: true }).click();

    const replacement = await page.locator('input[readonly]').inputValue();
    expect(replacement).not.toBe(old);

    await guest.getByLabel('초대 코드', { exact: true }).fill(replacement);
    await guest.getByRole('button', { name: '함께 쓰기 시작', exact: true }).click();
    await expect(guest.getByRole('status')).toContainText('참여했어요');

    await page.reload();
    await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();

    await expect(page.locator('.member-row')).toHaveCount(2);
  } finally {
    await context.close();
  }
});

test('shared categories rename across accounts and archived filters keep historical totals', async ({
  page,
  browser,
}, info) => {
  await signup(page);

  const me = await (await page.request.get('/api/me')).json();
  const group = me.groups[0].id;

  const settingsName = info.project.name === 'mobile' ? '설정 열기' : '설정';
  await page.getByRole('button', { name: settingsName, exact: true }).click();
  await page.getByRole('button', { name: '함께 쓰는 카테고리', exact: true }).click();
  await page.getByLabel('카테고리 이름', { exact: true }).fill('아이 간식');
  await page.getByRole('combobox', { name: '기본 분류', exact: true }).selectOption('식비');
  const created = page.waitForResponse(
    response => response.url().endsWith('/categories') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: '공통 카테고리 추가', exact: true }).click();
  const category = await (await created).json();
  await expect(page.getByLabel('아이 간식 이름', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  await page.getByRole('button', { name: '초대 코드 만들기', exact: true }).click();
  const token = await page.locator('input[readonly]').inputValue();
  const context = await browser.newContext({
    baseURL: e2eOrigin(),
    viewport: page.viewportSize() ?? undefined,
  });

  try {
    const second = await context.newPage();
    await signup(second, '공유 테스터');

    await second.getByRole('button', { name: settingsName, exact: true }).click();
    await second.getByRole('button', { name: '함께 쓰는 카테고리', exact: true }).click();
    await expect(second.locator('.group-category-row')).toHaveCount(0);
    await second.getByRole('button', { name: '함께 쓰기', exact: true }).click();
    await second.getByRole('button', { name: '초대 코드로 참여', exact: true }).click();
    await second.getByLabel('초대 코드', { exact: true }).fill(token);
    await second.getByRole('button', { name: '함께 쓰기 시작', exact: true }).click();
    await expect(second.getByRole('status')).toContainText('참여했어요');
    await second
      .getByRole('combobox', {
        name: info.project.name === 'mobile' ? '모바일 가계부 선택' : '가계부 선택',
        exact: true,
      })
      .selectOption(group);
    await second.getByRole('button', { name: settingsName, exact: true }).click();
    await second.getByRole('button', { name: '함께 쓰는 카테고리', exact: true }).click();
    await expect(second.getByLabel('아이 간식 이름', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '나의 다이어리', exact: true }).click();
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await page.getByRole('button', { name: '직접 기록', exact: true }).click();
    await page.getByLabel('어디에서', { exact: true }).fill('학교앞 가게');
    await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
    await page.getByLabel('금액', { exact: true }).fill('5500');
    await page
      .getByRole('combobox', { name: '카테고리', exact: true })
      .selectOption(`group:${category.id}`);
    await page.getByRole('button', { name: '기록 저장', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await second.getByLabel('아이 간식 이름', { exact: true }).fill('학교 간식');
    await second.getByRole('button', { name: '이름 저장', exact: true }).click();
    await expect(second.getByLabel('학교 간식 이름', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator('.big-money')).toContainText('5,500');
    await expect(page.locator('.bars')).toContainText('학교 간식');
    await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
    await page
      .locator('.widget-total')
      .getByRole('button', { name: '이번 달, 우리의 소비 편집', exact: true })
      .click();
    await page
      .locator('.inspector')
      .getByRole('combobox', { name: '카테고리', exact: true })
      .selectOption(`group:${category.id}`);
    await page
      .locator('.inspector')
      .getByRole('button', { name: '꾸민 다이어리 저장', exact: true })
      .click();
    await expect(page.getByRole('status')).toContainText('저장');
    await second.getByRole('button', { name: '보관', exact: true }).click();
    await expect(second.getByRole('button', { name: '다시 사용', exact: true })).toBeVisible();

    await page.reload();
    await expect(page.locator('.big-money')).toContainText('5,500');

    const saved = await (await page.request.get(`/api/groups/${group}/dashboards`)).json();
    expect(saved[0].document.widgets[0].query.groupCategoryId).toBe(category.id);
    const rows = await (await page.request.get(`/api/groups/${group}/transactions`)).json();

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount: 5500, category: '식비', groupCategoryId: category.id });

    // Archived, the category still names the row and its bar, and the saved filter keeps counting it.
    const archivedRows = [
      recordedRow('테스터', {
        merchant: '학교앞 가게',
        amountWon: 5500,
        category: '식비',
        sharedCategory: '학교 간식',
      }),
    ];
    await expectLedgerViews(page, {
      state: {
        rows: archivedRows,
        widgets: [
          { kind: 'total', title: '이번 달, 우리의 소비', filter: { sharedCategory: '학교 간식' } },
          ...newDiaryWidgets.slice(1),
        ],
      },
      viewer: '테스터',
    });
    await second.reload();
    await expectLedgerViews(second, { state: { rows: archivedRows }, viewer: '공유 테스터' });

    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await page.getByRole('button', { name: '직접 기록', exact: true }).click();
    await expect(
      page.getByRole('dialog').locator(`option[value="group:${category.id}"]`),
    ).toHaveCount(0);
    await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
    await page.screenshot({
      path: `reports/group-categories-${info.project.name}.png`,
      fullPage: true,
    });
  } finally {
    await context.close();
  }
});

test('password settings retain current access, revoke a second session and accept only the new password', async ({
  page,
  browser,
}, info) => {
  await signup(page);

  const email = await page.evaluate(async () => {
    const me = await (await fetch('/api/me')).json();
    return me.user.id;
  });

  const { Store } = await import('../../server/store');
  const store = await Store.openSqlite(e2eDatabasePath());

  const user = await store.db.prepare('SELECT email FROM users WHERE id=?').get(email);
  if (!user) throw new Error('The registered user is missing from the e2e database.');
  const address = String(user.email);
  await store.close();

  const context = await browser.newContext({ baseURL: e2eOrigin() });

  try {
    const response = await context.request.post('/api/auth/login', {
      headers: { origin: e2eOrigin() },
      data: { email: address, password: 'test-password-123!' },
    });
    expect(response.status()).toBe(200);

    await page
      .getByRole('button', {
        name: info.project.name === 'mobile' ? '설정 열기' : '설정',
        exact: true,
      })
      .click();
    await page.getByRole('button', { name: '비밀번호 변경', exact: true }).click();
    await page.getByLabel('현재 비밀번호', { exact: true }).fill('test-password-123!');
    await page.getByLabel('새 비밀번호', { exact: true }).fill('new-ui-password-456!');
    await page.getByLabel('새 비밀번호 확인', { exact: true }).fill('different-password!');
    await page.getByRole('button', { name: '비밀번호 변경하기', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('서로 달라요');
    expect((await context.request.get('/api/me')).status()).toBe(200);
    await page.getByLabel('새 비밀번호 확인', { exact: true }).fill('new-ui-password-456!');
    await page.getByRole('button', { name: '비밀번호 변경하기', exact: true }).click();
    await expect(
      page
        .locator('section')
        .filter({ has: page.getByRole('heading', { name: '비밀번호 변경', exact: true }) })
        .getByRole('status'),
    ).toContainText('비밀번호를 변경했어요');
    await expect(page.getByLabel('현재 비밀번호', { exact: true })).toHaveValue('');
    expect((await context.request.get('/api/me')).status()).toBe(401);
    // Exercise a CSRF-protected write using the freshly rotated token.
    await backToSettingsIndex(page);
    await page.getByRole('button', { name: '함께 쓰는 카테고리', exact: true }).click();
    await page.getByLabel('카테고리 이름', { exact: true }).fill('비밀번호 변경 후');
    await page.getByRole('button', { name: '공통 카테고리 추가', exact: true }).click();
    await expect(page.getByLabel('비밀번호 변경 후 이름', { exact: true })).toBeVisible();
    await backToSettingsIndex(page);
    await page.getByRole('button', { name: '이 계정에서 로그아웃', exact: true }).click();
    await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();
    expect((await page.request.get('/api/me')).status()).toBe(401);
    expect(
      (
        await context.request.post('/api/auth/login', {
          headers: { origin: e2eOrigin() },
          data: { email: address, password: 'test-password-123!' },
        })
      ).status(),
    ).toBe(401);
    expect(
      (
        await context.request.post('/api/auth/login', {
          headers: { origin: e2eOrigin() },
          data: { email: address, password: 'new-ui-password-456!' },
        })
      ).status(),
    ).toBe(200);
  } finally {
    await context.close();
  }
});

for (const loss of ['body', 'connection'] as const)
  test(`password response ${loss} loss refreshes the rotated CSRF without changing the password twice`, async ({
    page,
  }, info) => {
    await signup(page);
    let commits = 0;

    await page.route('**/api/auth/password', async route => {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      commits++;

      if (loss === 'body') await route.fulfill({ response, body: '{' });
      else await route.abort('connectionreset');
    });

    await page
      .getByRole('button', {
        name: info.project.name === 'mobile' ? '설정 열기' : '설정',
        exact: true,
      })
      .click();
    await page.getByRole('button', { name: '비밀번호 변경', exact: true }).click();
    await page.getByLabel('현재 비밀번호', { exact: true }).fill('test-password-123!');
    await page.getByLabel('새 비밀번호', { exact: true }).fill('response-loss-password!');
    await page.getByLabel('새 비밀번호 확인', { exact: true }).fill('response-loss-password!');
    await page.getByRole('button', { name: '비밀번호 변경하기', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('변경되었을 수 있어요');
    expect(commits).toBe(1);
    await expect(page.getByLabel('현재 비밀번호', { exact: true })).toHaveValue('');
    await backToSettingsIndex(page);
    await page.getByRole('button', { name: '함께 쓰는 카테고리', exact: true }).click();
    await page.getByLabel('카테고리 이름', { exact: true }).fill('응답 유실 후');
    await page.getByRole('button', { name: '공통 카테고리 추가', exact: true }).click();
    await expect(page.getByLabel('응답 유실 후 이름', { exact: true })).toBeVisible();
    expect(commits).toBe(1);
  });

test('startup connection failure preserves login and offers retry instead of signup', async ({
  page,
}) => {
  await signup(page);
  let unavailable: 'network' | 'server' | null = 'network';

  await page.route('**/api/me', async route => {
    if (unavailable === 'network') await route.abort('internetdisconnected');
    else if (unavailable === 'server')
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'temporarily unavailable' }),
      });
    else await route.continue();
  });

  await page.reload();
  await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
  await expect(page.locator('.auth-form form')).toHaveCount(0);
  await page.screenshot({ path: `reports/startup-unavailable-${test.info().project.name}.png` });
  unavailable = 'server';
  await page.getByRole('button', { name: '연결 다시 시도' }).click();
  await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
  await expect(page.locator('.auth-form form')).toHaveCount(0);
  unavailable = null;
  await page.getByRole('button', { name: '연결 다시 시도' }).click();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  await page
    .getByRole('button', {
      name: test.info().project.name === 'mobile' ? '설정 열기' : '설정',
      exact: true,
    })
    .click();
  await expect(page.getByText('테스터님으로 로그인했어요.')).toBeVisible();
});

test('unresponsive startup request times out and same-account retry succeeds', async ({ page }) => {
  await signup(page);
  await page.route('**/api/me', () => {});
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요', {
    timeout: 20000,
  });
  await expect(page.locator('.auth-form form')).toHaveCount(0);
  await page.unroute('**/api/me');
  await page.getByRole('button', { name: '연결 다시 시도' }).click();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
});

test('committed import with failed refresh offers read-only recovery without duplicate writes', async ({
  page,
}) => {
  await signup(page);
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page.getByRole('radio', { name: '초록의 여유', exact: true }).check();

  let unavailable = true,
    writes = 0;

  await page.route('**/api/groups/*/transactions', async route => {
    if (route.request().method() === 'POST') {
      writes++;
      await route.continue();
    } else if (unavailable)
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'temporarily unavailable' }),
      });
    else await route.continue();
  });

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('복구카페');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('7700');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('합계가 이전 값일 수 있습니다');
  unavailable = false;
  await page.getByRole('button', { name: '소비 내역 다시 불러오기' }).click();
  await expect(page.locator('.big-money')).toContainText('7,700');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(writes).toBe(1);
  await expect(page.locator('.app')).toHaveClass(/theme-sage/);
  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('저장');
  await page.reload();
  await expect(page.locator('.app')).toHaveClass(/theme-sage/);
  await expect(page.locator('.big-money')).toContainText('7,700');
});

test('initial ledger categories failure hides unknown totals and restores saved diary on retry', async ({
  page,
}) => {
  await signup(page);
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('조회 복구 시험');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('시험카드');
  await page.getByLabel('금액', { exact: true }).fill('9000');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.locator('.big-money')).toHaveText('9,000원');
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page.getByRole('radio', { name: '복숭아 다이어리', exact: true }).check();
  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('저장');
  let retryWrites = 0;

  await page.route('**/api/groups/*/**', async route => {
    if (route.request().method() !== 'GET') retryWrites++;
    await route.continue();
  });

  const failedPath = '**/api/groups/*/categories';
  await page.route(failedPath, route =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'temporarily unavailable' }),
    }),
  );
  await page.reload();
  await expect(page.getByRole('button', { name: '소비 내역 다시 불러오기' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('아직 소비 내역과 합계를 확인할 수 없습니다');
  await expect(page.locator('.big-money')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '다이어리 꾸미기', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '소비 내역 다시 불러오기' }).click();
  await expect(page.getByRole('button', { name: '소비 내역 다시 불러오기' })).toBeEnabled();
  await expect(page.locator('.big-money')).toHaveCount(0);

  await page.screenshot({
    path: `reports/ledger-unavailable-${test.info().project.name}.png`,
    fullPage: true,
  });

  await page.unroute(failedPath);
  await page.getByRole('button', { name: '소비 내역 다시 불러오기' }).click();
  await expect(page.locator('.app')).toHaveClass(/theme-peach/);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.big-money')).toHaveText('9,000원');
  expect(retryWrites).toBe(0);
});

test('starting signed in, or after reconnecting, never flashes the unavailable-ledger alert', async ({
  page,
}) => {
  const unavailableShown = await recordUnavailableLedgerScreens(page);
  await signup(page);

  await page.reload();
  await expect(page.locator('.big-money')).toBeVisible();
  await expect(unavailableShown).toHaveCount(0);

  const sessionPath = '**/api/me';
  await page.route(sessionPath, route => route.abort('internetdisconnected'));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('서버에 연결하지 못해');
  await page.unroute(sessionPath);
  await page.getByRole('button', { name: '연결 다시 시도', exact: true }).click();
  await expect(page.locator('.big-money')).toBeVisible();
  await expect(unavailableShown).toHaveCount(0);
});

test('a ledger that fails to load at start shows the unavailable alert with its error reference', async ({
  page,
}) => {
  await signup(page);
  const failedPath = '**/api/groups/*/transactions';
  await page.route(failedPath, route =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      headers: { 'x-trace-id': '0af7651916cd43dd8448eb211c80319c' },
      body: JSON.stringify({ error: 'temporarily unavailable' }),
    }),
  );
  await page.reload();
  const unavailable = page.locator('.ledger-unavailable');
  await expect(unavailable.getByRole('alert')).toContainText('가계부를 불러오지 못했어요');
  await expect(unavailable).toContainText('오류 번호 0af76519');
  await page.unroute(failedPath);
});
