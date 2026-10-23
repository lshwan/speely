import type { Locator } from '@playwright/test';
import { openTab, signIn, signUp } from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';
import {
  addWidget,
  chooseTheme,
  saveDiary,
  startEditing,
  widget,
} from '../../device/helpers/diary-screens';
import { recordManually, wonText } from '../../device/helpers/ledger-screens';
import {
  expectLedgerViews,
  expectLedgerViewsOnBoth,
  recordedRow,
} from '../../device/helpers/ledger-views';
import { expect, test } from '../helpers/acceptance-test';

// The diary: widgets with exact totals, decorating and saving, the encrypted design draft, and the ledger chat
// through the deployment's real Jev with its answer saved to the diary.

const chatTimeoutMs = 120000;

function themeOf(device: Device): Locator {
  return device.page().locator('.app');
}

async function twoBrowsers(
  { onWeb, openWeb }: { onWeb: Device; openWeb: () => Promise<Device> },
  account: { name: string; email: string; password: string },
): Promise<{ actor: Device; observer: Device }> {
  await signUp(onWeb, account);
  const observer = await openWeb();
  await signIn(observer, account);
  return { actor: onWeb, observer };
}

test('[W18] widgets show exact totals, and a decorated diary saves and looks the same after a reload and in another browser', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const account = accounts.create('다이어리 꾸미기');
  const devices = await twoBrowsers({ onWeb, openWeb }, account);
  const { actor, observer } = devices;
  const flowers = {
    merchant: '다이어리 꽃집',
    issuer: '시험카드',
    amountWon: 30000,
    category: '쇼핑',
  };
  const soup = { merchant: '다이어리 국밥', issuer: '시험카드', amountWon: 9500, category: '식비' };
  await recordManually(actor, flowers);
  await recordManually(actor, soup);
  const rows = [recordedRow(account.name, flowers), recordedRow(account.name, soup)];
  await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });

  await startEditing(actor);
  await chooseTheme(actor, 'peach');
  await actor.page().getByRole('combobox', { name: '글꼴', exact: true }).selectOption('hand');
  await addWidget(actor, {
    kind: '메모',
    title: '여행 메모',
    field: { label: '내용', value: '다음 달 여행 준비' },
  });
  await addWidget(actor, {
    kind: '예산',
    title: '이번 달 예산',
    field: { label: '예산', value: '120000' },
  });
  await actor.press(
    actor.page().getByRole('button', { name: '하루하루 쌓이는 기록 삭제', exact: true }),
  );
  await saveDiary(actor);

  const decorated = {
    rows,
    budgetWon: 120000,
    widgets: ['total', 'note', 'note', 'bars', 'receipt', 'gauge'] as const,
  };
  for (const device of [actor, observer]) {
    await device.restart();
    await expectLedgerViews(device, { state: decorated, viewer: account.name });
    await openTab(device, '나의 다이어리');
    await expect(themeOf(device)).toHaveClass(/theme-peach/);
    await expect(device.page().locator('.diary-grid').first()).toHaveClass(/font-hand/);
    await expect(widget(device, '여행 메모')).toContainText('다음 달 여행 준비');
    await expect(widget(device, '하루하루 쌓이는 기록')).toHaveCount(0);
  }
});

test('[W19] keeps an encrypted design draft across a reload, restores it, and clears it once saved', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const account = accounts.create('디자인 초안');
  const { actor, observer } = await twoBrowsers({ onWeb, openWeb }, account);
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
  // The draft is this browser's only.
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
});

test("[W20] answers a spending question through Jev with the ledger's exact total, and the answer saved to the diary survives a reload", async ({
  onWeb,
  accounts,
}) => {
  const account = accounts.create('소비 이야기');
  await signUp(onWeb, account);
  const cafes = [
    { merchant: '이야기 카페 아침', issuer: '시험카드', amountWon: 5600, category: '카페' },
    { merchant: '이야기 카페 오후', issuer: '시험카드', amountWon: 4400, category: '카페' },
  ];
  const lunch = { merchant: '이야기 국밥', issuer: '시험카드', amountWon: 9000, category: '식비' };
  for (const record of [...cafes, lunch]) await recordManually(onWeb, record);
  const cafeTotalWon = cafes.reduce((sum, record) => sum + record.amountWon, 0);

  await openTab(onWeb, '소비 이야기');
  const page = onWeb.page();
  await page
    .getByRole('textbox', { name: '소비 질문', exact: true })
    .fill('이번 달 카페에 얼마 썼어?');
  await onWeb.press(page.getByRole('button', { name: '질문 보내기', exact: true }));
  const answer = page.locator('.message.assistant');
  await expect(answer).toHaveCount(1, { timeout: chatTimeoutMs });
  await expect(answer).toContainText(wonText(cafeTotalWon));

  await onWeb.press(answer.getByRole('button', { name: '다이어리에 담기', exact: true }));
  await expect(page.locator('.widget')).toHaveCount(6);
  await onWeb.press(page.getByRole('button', { name: '요소 편집 닫기', exact: true }));
  await saveDiary(onWeb);
  await onWeb.restart();
  await openTab(onWeb, '나의 다이어리');
  await expect(page.locator('.widget')).toHaveCount(6);
  await expect(page.locator('.diary-grid')).toContainText(wonText(cafeTotalWon));
});
