import { openTab, signUp } from '../../device/helpers/account-screens';
import {
  addWidget,
  chooseTheme,
  saveDiary,
  startEditing,
  widget,
} from '../../device/helpers/diary-screens';
import { recordManually } from '../../device/helpers/ledger-screens';
import {
  expectLedgerViews,
  expectLedgerViewsOnBoth,
  recordedRow,
} from '../../device/helpers/ledger-views';
import { expect, test } from '../helpers/acceptance-test';
import {
  answerPersonQuestion,
  answerSpendingQuestion,
  keepDesignDraft,
  themeOf,
} from '../scenarios/diary';
import { signUpOnTwoBrowsers } from '../helpers/device-pair';

// The diary: widgets with exact totals, decorating and saving, the encrypted design draft, and the ledger chat
// through the deployment's real Jev with its answer saved to the diary.

test('[W18] widgets show exact totals, and a decorated diary saves and looks the same after a reload and in another browser', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const account = accounts.create('다이어리 꾸미기');
  const devices = await signUpOnTwoBrowsers({ onWeb, openWeb }, account);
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
  await keepDesignDraft(await signUpOnTwoBrowsers({ onWeb, openWeb }, account), account);
});

test("[W20] answers a spending question through Jev with the ledger's exact total, and the answer saved to the diary survives a reload", async ({
  onWeb,
  accounts,
}) => {
  await signUp(onWeb, accounts.create('소비 이야기'));
  await answerSpendingQuestion(onWeb);
});

test("[W26] answers a question about what a partner in a shared ledger spent through Jev with the ledger's exact total for that person, and the answer saved to the diary survives a reload", async ({
  onWeb,
  accounts,
  target,
  traces,
}) => {
  const owner = accounts.create('사람 이야기 주인');
  await signUp(onWeb, owner);
  await answerPersonQuestion(onWeb, {
    owner,
    partner: accounts.create('짝꿍 하늘'),
    api: { origin: target.origin, traces },
  });
});
