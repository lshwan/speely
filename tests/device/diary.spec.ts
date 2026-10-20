import { expect, type Locator } from '@playwright/test';
import { openTab, signIn, signUp, syntheticAccount } from './helpers/account-screens';
import { devicesFor, startingDevices, type Device } from './helpers/devices';
import { addWidget, chooseTheme, saveDiary, startEditing, widget } from './helpers/diary-screens';
import { recordManually } from './helpers/ledger-screens';
import { expectLedgerViews, expectLedgerViewsOnBoth, recordedRow } from './helpers/ledger-views';
import { test } from './helpers/phone-session';

// The diary dashboard: widgets with exact totals, decorating and saving, encrypted design drafts and save conflicts, from either device.

function themeOf(device: Device): Locator {
  return device.page().locator('.app');
}

for (const startedOn of startingDevices) {
  test(`widgets show exact totals, and a decorated diary saves and looks the same after a restart and on the other device (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor, observer } = devices;
    const account = syntheticAccount('다이어리 꾸미기');
    await signUp(actor, account);
    await signIn(observer, account);
    const flowers = {
      merchant: '다이어리 꽃집',
      issuer: '시험카드',
      amountWon: 30000,
      category: '쇼핑',
    };
    const soup = {
      merchant: '다이어리 국밥',
      issuer: '시험카드',
      amountWon: 9500,
      category: '식비',
    };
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

    const expectDecorated = async (device: Device) => {
      await expect(themeOf(device)).toHaveClass(/theme-peach/);
      await expect(device.page().locator('.diary-grid').first()).toHaveClass(/font-hand/);
      await expect(widget(device, '여행 메모')).toContainText('다음 달 여행 준비');
      await expect(widget(device, '하루하루 쌓이는 기록')).toHaveCount(0);
      await expect(device.page().locator('.widget')).toHaveCount(6);
    };

    const decorated = {
      rows,
      budgetWon: 120000,
      widgets: ['total', 'note', 'note', 'bars', 'receipt', 'gauge'] as const,
    };
    await actor.restart();
    await expectLedgerViews(actor, { state: decorated, viewer: account.name });
    await openTab(actor, '나의 다이어리');
    await expectDecorated(actor);
    await observer.restart();
    await expectLedgerViews(observer, { state: decorated, viewer: account.name });
    await openTab(observer, '나의 다이어리');
    await expectDecorated(observer);
  });

  test(`keeps an encrypted design draft across a restart, restores it, and clears it once saved (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor, observer } = devices;
    const account = syntheticAccount('디자인 초안');
    await signUp(actor, account);
    await signIn(observer, account);
    await startEditing(actor);
    await chooseTheme(actor, 'midnight');
    const draftPanel = () => actor.page().getByRole('region', { name: '디자인 초안 보관' });
    await actor.press(
      draftPanel().getByRole('button', { name: '디자인 기기에 보관', exact: true }),
    );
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
  });
}

test('settles design saves that conflict between the phone and the web either way', async ({
  onPhone,
  onWeb,
  phone,
}) => {
  const account = syntheticAccount('디자인 충돌');
  await signUp(onPhone, account);
  await startEditing(onPhone);
  await saveDiary(onPhone);
  await signIn(onWeb, account);

  await startEditing(onPhone);
  await chooseTheme(onPhone, 'peach');
  await saveDiary(onPhone);

  // The web still has the first save, so its save conflicts; it takes the phone's design.
  await startEditing(onWeb);
  await chooseTheme(onWeb, 'sage');
  await onWeb.press(onWeb.page().getByRole('button', { name: '변경 저장', exact: true }));
  const webConflict = onWeb.page().getByRole('region', { name: '디자인 저장 충돌' });
  await expect(
    webConflict.getByRole('heading', { name: '다른 기기에서 디자인을 변경했어요', exact: true }),
  ).toBeVisible();
  await onWeb.press(webConflict.getByRole('button', { name: '최신 디자인 사용', exact: true }));
  await expect(
    onWeb.page().getByRole('status').filter({ hasText: '서버의 최신 디자인을 불러왔어요.' }),
  ).toBeVisible();
  await expect(themeOf(onWeb)).toHaveClass(/theme-peach/);
  await startEditing(onWeb);
  await onWeb.page().getByRole('combobox', { name: '글꼴', exact: true }).selectOption('serif');
  await saveDiary(onWeb);

  // Now the phone is stale; it keeps its own edit and replaces the web's.
  await startEditing(onPhone);
  await chooseTheme(onPhone, 'midnight');
  await onPhone.press(onPhone.page().getByRole('button', { name: '변경 저장', exact: true }));
  const phoneConflict = onPhone.page().getByRole('region', { name: '디자인 저장 충돌' });
  await onPhone.press(
    phoneConflict.getByRole('button', { name: '현재 편집으로 다시 저장', exact: true }),
  );
  await expect(
    onPhone.page().getByRole('status').filter({ hasText: '다이어리를 저장했어요.' }),
  ).toBeVisible();

  await onWeb.page().reload();
  await expect(themeOf(onWeb)).toHaveClass(/theme-midnight/);
  await expect(onWeb.page().locator('.diary-grid').first()).toHaveClass(/font-sans/);
  await phone.relaunch();
  await expect(themeOf(onPhone)).toHaveClass(/theme-midnight/);
});

test("asks Android for dark status and navigation bar icons over the app's light canvas", async ({
  onPhone,
  phone,
}) => {
  await signUp(onPhone, syntheticAccount('시스템 표시줄'));
  await openTab(onPhone, '나의 다이어리');
  const windows = (await phone.adb.run('shell', 'dumpsys', 'window')).stdout;
  const appearance = /mLastAppearance=(.*)/.exec(windows)?.[1] ?? '';
  expect(appearance.split(' ')).toEqual(
    expect.arrayContaining(['LIGHT_STATUS_BARS', 'LIGHT_NAVIGATION_BARS']),
  );
});
