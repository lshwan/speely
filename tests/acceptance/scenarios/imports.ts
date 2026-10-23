import { expect } from '@playwright/test';
import type { SyntheticAccount } from '../../device/helpers/account-screens';
import { pasteSource } from '../../device/helpers/import-screens';
import { openImport, seoulToday } from '../../device/helpers/ledger-screens';
import { expectLedgerViewsOnBoth } from '../../device/helpers/ledger-views';
import type { DevicePair } from '../helpers/device-pair';
import { cardMessages, cardRows } from '../helpers/synthetic-card-text';

// Steps shared by the web and phone cases: the encrypted import draft.

/** An import draft kept on the actor survives its restart, resumes with its text, and is deleted on request. */
export async function keepImportDraft(
  devices: DevicePair,
  account: SyntheticAccount,
): Promise<void> {
  const { actor } = devices;
  const source = cardMessages(cardRows(seoulToday()));
  const dialog = await openImport(actor);
  await pasteSource(actor, source);
  await actor.press(dialog.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }));
  await expect(
    dialog
      .getByRole('status')
      .filter({ hasText: '원문과 확인 내역을 이 기기에 암호화해 보관했어요.' }),
  ).toBeVisible();
  await actor.press(dialog.getByRole('button', { name: '가져오기 닫기', exact: true }));
  await expectLedgerViewsOnBoth(devices, { state: { rows: [] }, viewer: account.name });

  await actor.restart();
  const resumed = await openImport(actor);
  await actor.press(resumed.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }));
  await expect(resumed.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(
    source,
  );
  await actor.press(resumed.getByRole('button', { name: '가져오기 초안 삭제', exact: true }));
  await expect(
    resumed.getByRole('status').filter({ hasText: '기기의 가져오기 초안을 삭제했어요.' }),
  ).toBeVisible();

  await actor.restart();
  const reopened = await openImport(actor);
  await expect(
    reopened.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }),
  ).toHaveCount(0);
  await actor.press(reopened.getByRole('button', { name: '가져오기 닫기', exact: true }));
}
