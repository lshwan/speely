import { test, expect, type Page } from '@playwright/test';
import { recordManually, recordRefund } from './helpers/ledger-actions';
import {
  joinLedger,
  multiContextTimeoutMs,
  newProjectContext,
  openLedger,
  registerSyntheticAccount,
  reloadLedger,
} from './helpers/ledger-accounts';
import {
  expectLedgerViews,
  openAppPage,
  recordedRow,
  refundRow,
  type LedgerRow,
} from './helpers/ledger-views';

const secretMerchant = '깜짝선물가게';

/** Presses the switch on the recorder's `secretMerchant` row whose amount reads `amountText`. */
async function toggleVisibility(page: Page, { amountText, action }: ToggleRequest): Promise<void> {
  await openAppPage(page, 'transactions');
  const row = page
    .locator('.transaction')
    .filter({ has: page.getByText(secretMerchant, { exact: true }) })
    .filter({ has: page.locator('.transaction-amount', { hasText: amountText }) });
  await row.getByRole('button', { name: `${secretMerchant} ${action}`, exact: true }).click();
  await expect(page.getByRole('status')).toContainText(
    action === '숨기기' ? '나만 보도록 숨겼어요' : '다시 모두에게 보여요',
  );
}

type ToggleRequest = { amountText: string; action: '숨기기' | '숨김 해제' };

test('a recorder hides a purchase and its refund from a partner, sees them marked, and shares them again', async ({
  page,
  browser,
}) => {
  test.setTimeout(multiContextTimeoutMs);
  const recorder = await registerSyntheticAccount(page.request, '숨김 기록자');
  const partnerContext = await newProjectContext(browser);

  try {
    const partner = await registerSyntheticAccount(partnerContext.request, '숨김 가족');
    const group = recorder.personalGroupId;
    await joinLedger(
      { request: page.request, account: recorder },
      { request: partnerContext.request, account: partner },
      group,
    );
    await openLedger(page, group);
    await recordManually(page, { merchant: secretMerchant, amountWon: 50000, category: '쇼핑' });
    await recordManually(page, { merchant: '동네빵집', amountWon: 4000, category: '식비' });
    await recordRefund(page, { merchant: secretMerchant, amountWon: 5000 });

    const partnerPage = await partnerContext.newPage();
    await openLedger(partnerPage, group);
    await recordManually(partnerPage, { merchant: '가족카페', amountWon: 6000, category: '카페' });

    const secret = recordedRow(recorder.name, {
      merchant: secretMerchant,
      amountWon: 50000,
      category: '쇼핑',
    });
    const shared: LedgerRow[] = [
      recordedRow(recorder.name, { merchant: '동네빵집', amountWon: 4000, category: '식비' }),
      recordedRow(partner.name, { merchant: '가족카페', amountWon: 6000, category: '카페' }),
    ];
    const everything = [...shared, secret, refundRow(secret, { amountWon: 5000 })];

    await reloadLedger(page);
    await toggleVisibility(page, { amountText: '50,000원', action: '숨기기' });
    const hiddenSwitches = page.getByRole('button', {
      name: `${secretMerchant} 숨김 해제`,
      exact: true,
    });
    await expect(hiddenSwitches).toHaveCount(2);
    await expect(
      page.locator('.transaction').filter({ hasText: '-5,000원' }).locator('.visibility-toggle'),
    ).toBeDisabled();
    await expect(page.locator('.transaction.is-hidden')).toHaveCount(2);
    const toggle = await page.locator('.visibility-toggle').first().boundingBox();
    expect(Math.min(toggle?.width ?? 0, toggle?.height ?? 0)).toBeGreaterThanOrEqual(44);
    await expectLedgerViews(page, { state: { rows: everything }, viewer: recorder.name });

    await reloadLedger(partnerPage);
    await expectLedgerViews(partnerPage, { state: { rows: shared }, viewer: partner.name });
    await expect(partnerPage.getByText(secretMerchant)).toHaveCount(0);
    await openAppPage(partnerPage, 'transactions');
    await expect(partnerPage.getByRole('button', { name: /숨기기$/ })).toHaveCount(1);

    await toggleVisibility(page, { amountText: '50,000원', action: '숨김 해제' });
    await expect(page.locator('.transaction.is-hidden')).toHaveCount(0);
    await reloadLedger(partnerPage);
    await expectLedgerViews(partnerPage, { state: { rows: everything }, viewer: partner.name });
  } finally {
    await partnerContext.close();
  }
});
