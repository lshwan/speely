import { expect, type Locator } from '@playwright/test';
import { openTab, waitForStart, type SyntheticAccount } from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';
import {
  chooseTheme,
  designRequest,
  expectDesignApplied,
  expectDesignShown,
  requestDesign,
  saveDiary,
  startEditing,
} from '../../device/helpers/diary-screens';
import { recordManually, wonText } from '../../device/helpers/ledger-screens';
import { expectLedgerViews } from '../../device/helpers/ledger-views';
import { sameDesignContent } from '../../../domain/design-equality';
import { savedDashboards, signInByApi, type SavedDashboard } from '../helpers/account-api';
import type { TracedOrigin } from '../helpers/case-traces';
import type { DevicePair } from '../helpers/device-pair';

// Steps shared by the web and phone cases: the encrypted design draft, the ledger chat through real Jev, and a
// design generated on the device by its own model.

const chatTimeoutMs = 120000;
const diaryWidgetsWithAnswer = 6;

export function themeOf(device: Device): Locator {
  return device.page().locator('.app');
}

/** A design draft kept on the actor survives its restart, stays off the observer, and clears once saved. */
export async function keepDesignDraft(
  devices: DevicePair,
  account: SyntheticAccount,
): Promise<void> {
  const { actor, observer } = devices;
  await startEditing(actor);
  await chooseTheme(actor, 'midnight');
  const draftPanel = () => actor.page().getByRole('region', { name: '디자인 초안 보관' });
  await actor.press(draftPanel().getByRole('button', { name: '디자인 기기에 보관', exact: true }));
  await expect(draftPanel().getByRole('status')).toHaveText(
    '디자인을 이 기기에 암호화해 보관했어요.',
  );

  await actor.restart();
  await expect(themeOf(actor)).toHaveClass(/theme-paper/);
  await expect(draftPanel()).toContainText('보관한 디자인: 우리의 소비 다이어리');
  // The draft is this device's only.
  await observer.restart();
  await expect(themeOf(observer)).toHaveClass(/theme-paper/);
  await expect(observer.page().getByRole('region', { name: '디자인 초안 보관' })).toHaveCount(0);

  await actor.press(
    draftPanel().getByRole('button', { name: '디자인 초안 이어 쓰기', exact: true }),
  );
  await actor.press(
    draftPanel().getByRole('button', { name: '보관한 디자인으로 바꾸기', exact: true }),
  );
  await expect(themeOf(actor)).toHaveClass(/theme-midnight/);
  await saveDiary(actor);
  await expect(draftPanel().getByRole('status')).toHaveText(
    '서버에 저장된 디자인의 기기 초안을 정리했어요.',
  );

  await actor.restart();
  await expect(themeOf(actor)).toHaveClass(/theme-midnight/);
  await expect(draftPanel()).toHaveCount(0);
  await observer.restart();
  await expect(themeOf(observer)).toHaveClass(/theme-midnight/);
  await expectLedgerViews(observer, { state: { rows: [] }, viewer: account.name });
}

/** A spending question answered through Jev with the ledger's exact total, saved to the diary across a restart. */
export async function answerSpendingQuestion(device: Device): Promise<void> {
  const cafes = [
    { merchant: '이야기 카페 아침', issuer: '시험카드', amountWon: 5600, category: '카페' },
    { merchant: '이야기 카페 오후', issuer: '시험카드', amountWon: 4400, category: '카페' },
  ];
  const lunch = { merchant: '이야기 국밥', issuer: '시험카드', amountWon: 9000, category: '식비' };
  for (const record of [...cafes, lunch]) await recordManually(device, record);
  const cafeTotalWon = cafes.reduce((sum, record) => sum + record.amountWon, 0);

  await openTab(device, '소비 이야기');
  const page = device.page();
  await page
    .getByRole('textbox', { name: '소비 질문', exact: true })
    .fill('이번 달 카페에 얼마 썼어?');
  await device.press(page.getByRole('button', { name: '질문 보내기', exact: true }));
  const answer = page.locator('.message.assistant');
  await expect(answer).toHaveCount(1, { timeout: chatTimeoutMs });
  await expect(answer).toContainText(wonText(cafeTotalWon));

  await device.press(answer.getByRole('button', { name: '다이어리에 담기', exact: true }));
  await expect(page.locator('.widget')).toHaveCount(diaryWidgetsWithAnswer);
  await device.press(page.getByRole('button', { name: '요소 편집 닫기', exact: true }));
  await saveDiary(device);
  // A phone relaunch replaces the page, so it is looked up again.
  await device.restart();
  await openTab(device, '나의 다이어리');
  await expect(device.page().locator('.widget')).toHaveCount(diaryWidgetsWithAnswer);
  await expect(device.page().locator('.diary-grid')).toContainText(wonText(cafeTotalWon));
}

/** The account's one saved diary design, read through the API as the server stored it. */
async function savedDesign(api: TracedOrigin, account: SyntheticAccount): Promise<SavedDashboard> {
  const session = await signInByApi(api, account);
  try {
    const saved = await savedDashboards(session);
    expect(saved).toHaveLength(1);
    return saved[0];
  } finally {
    await session.context.dispose();
  }
}

/**
 * A design the actor's on-device model generates (downloading the model first, when it has none) is saved as a new
 * revision, kept across the actor's restart, and shown on the observer.
 */
export async function designDiaryOnDevice(
  { actor, observer }: DevicePair,
  {
    account,
    api,
    designTimeoutMs,
  }: { account: SyntheticAccount; api: TracedOrigin; designTimeoutMs: number },
): Promise<void> {
  await startEditing(actor);
  await saveDiary(actor);
  const baseline = await savedDesign(api, account);

  await requestDesign(actor, designRequest);
  await expectDesignApplied(actor, designTimeoutMs);
  await saveDiary(actor);
  const designed = await savedDesign(api, account);
  expect(designed.revision).toBe(baseline.revision + 1);
  // The model's exact choices are its own; the saved design must differ from the one it replaced.
  expect(sameDesignContent(baseline.document, designed.document)).toBe(false);

  await actor.restart();
  expect(await waitForStart(actor)).toBe('signed-in');
  await startEditing(actor);
  await expectDesignShown(actor, designed.document);
  await observer.restart();
  await startEditing(observer);
  await expectDesignShown(observer, designed.document);
}
