import { expect, type Locator } from '@playwright/test';
import { openSettingsSection, type SyntheticAccount } from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';
import { openImport, recordManually } from '../../device/helpers/ledger-screens';
import {
  expectLedgerViewsOnBoth,
  recordedRow,
  type LedgerRow,
} from '../../device/helpers/ledger-views';
import type { DevicePair } from '../helpers/device-pair';

// Steps shared by the web and phone cases: shared categories and the pattern-improvement consent.

export function settingsPanel(device: Device, heading: string): Locator {
  const page = device.page();
  return page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
}

/** A shared category added on the actor, renamed, archived and restored, relabels both devices' views. */
export async function relabelSharedCategory(
  devices: DevicePair,
  account: SyntheticAccount,
): Promise<void> {
  const { actor } = devices;
  await openSettingsSection(actor, '함께 쓰는 카테고리');
  const panel = settingsPanel(actor, '함께 쓰는 카테고리');
  await panel.getByLabel('카테고리 이름', { exact: true }).fill('아이 간식');
  await panel.getByRole('combobox', { name: '기본 분류', exact: true }).selectOption('식비');
  await actor.press(panel.getByRole('button', { name: '공통 카테고리 추가', exact: true }));
  await expect(panel.getByRole('textbox', { name: '아이 간식 이름', exact: true })).toHaveValue(
    '아이 간식',
  );

  const bakery = {
    merchant: '공통 카테고리 빵집',
    issuer: '시험카드',
    amountWon: 6400,
    category: '아이 간식',
  };
  const lunch = {
    merchant: '공통 카테고리 국밥',
    issuer: '시험카드',
    amountWon: 9000,
    category: '식비',
  };
  await recordManually(actor, bakery);
  await recordManually(actor, lunch);
  const rowsLabelled = (label: string): LedgerRow[] => [
    recordedRow(account.name, { ...bakery, category: label }),
    recordedRow(account.name, lunch),
  ];
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: rowsLabelled('아이 간식') },
    viewer: account.name,
  });

  await openSettingsSection(actor, '함께 쓰는 카테고리');
  await panel.getByRole('textbox', { name: '아이 간식 이름', exact: true }).fill('아이 간식비');
  await actor.press(panel.getByRole('button', { name: '이름 저장', exact: true }));
  await expect(panel.getByRole('textbox', { name: '아이 간식비 이름', exact: true })).toBeVisible();
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: rowsLabelled('아이 간식비') },
    viewer: account.name,
  });

  // Archiving hides the category from new records; past records keep its name and their own bar.
  await openSettingsSection(actor, '함께 쓰는 카테고리');
  await actor.press(panel.getByRole('button', { name: '보관', exact: true }));
  await expect(panel.locator('.group-category-row')).toContainText('식비 · 보관됨');
  const dialog = await openImport(actor);
  await actor.press(dialog.getByRole('button', { name: '직접 기록', exact: true }));
  await expect(
    dialog
      .getByRole('combobox', { name: '카테고리', exact: true })
      .getByRole('option', { name: '아이 간식비 (보관됨)' }),
  ).toHaveCount(0);
  await actor.press(dialog.getByRole('button', { name: '가져오기 닫기', exact: true }));
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: rowsLabelled('아이 간식비') },
    viewer: account.name,
  });

  await openSettingsSection(actor, '함께 쓰는 카테고리');
  await actor.press(panel.getByRole('button', { name: '다시 사용', exact: true }));
  await expect(panel.locator('.group-category-row')).not.toContainText('보관됨');
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: rowsLabelled('아이 간식비') },
    viewer: account.name,
  });
}

/** The pattern-improvement consent turned on and off on the actor holds across restarts and on the observer. */
export async function togglePatternConsent({ actor, observer }: DevicePair): Promise<void> {
  // A restart can replace the page, so the checkbox is looked up again each time.
  const consent = (device: Device) =>
    settingsPanel(device, '소비 패턴 개선 참여').getByLabel('선택적으로 참여하기', {
      exact: true,
    });
  await openSettingsSection(actor, '소비 패턴 개선 참여');
  await expect(consent(actor)).not.toBeChecked();
  await actor.press(consent(actor));
  await expect(
    actor
      .page()
      .getByRole('status')
      .filter({ hasText: '지금부터 확인하는 분류가 개선에 기여해요.' }),
  ).toBeVisible();

  await actor.restart();
  await openSettingsSection(actor, '소비 패턴 개선 참여');
  await expect(consent(actor)).toBeChecked();
  await observer.restart();
  await openSettingsSection(observer, '소비 패턴 개선 참여');
  await expect(consent(observer)).toBeChecked();

  await actor.press(consent(actor));
  await expect(
    actor
      .page()
      .getByRole('status')
      .filter({ hasText: '참여를 철회하고 기존 기여 데이터를 삭제했어요.' }),
  ).toBeVisible();
  await expect(consent(actor)).not.toBeChecked();
  await observer.restart();
  await openSettingsSection(observer, '소비 패턴 개선 참여');
  await expect(consent(observer)).not.toBeChecked();
}
