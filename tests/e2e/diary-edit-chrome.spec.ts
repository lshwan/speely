import { test, expect, type Page } from '@playwright/test';
import { openLedger, registerSyntheticAccount } from './helpers/ledger-accounts';
import { editWidget, saveDiary } from './helpers/ledger-actions';

function widgetTitles(page: Page): Promise<string[]> {
  return page.locator('.diary-grid > article.widget h2').allTextContents();
}

test('a deleted widget comes back in place with 되돌리기, and the deletion saves only when left', async ({
  page,
}) => {
  const owner = await registerSyntheticAccount(page.request, '되돌리기 사용자');
  await openLedger(page, owner.personalGroupId);
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  const before = await widgetTitles(page);

  await page.getByRole('button', { name: '하루하루 쌓이는 기록 삭제', exact: true }).click();
  expect(await widgetTitles(page)).toEqual(
    before.filter(title => title !== '하루하루 쌓이는 기록'),
  );
  await expect(page.locator('.undo-bar')).toContainText('‘하루하루 쌓이는 기록’ 삭제됨');

  await page.getByRole('button', { name: '되돌리기', exact: true }).click();
  await expect(page.locator('.undo-bar')).toHaveCount(0);
  expect(await widgetTitles(page)).toEqual(before);

  await page.getByRole('button', { name: '어디에 썼을까? 삭제', exact: true }).click();
  await saveDiary(page);
  await page.reload();
  await expect(page.locator('.diary-grid > article.widget')).toHaveCount(before.length - 1);
  expect(await widgetTitles(page)).toEqual(before.filter(title => title !== '어디에 썼을까?'));
});

test('the inspector groups 모양 and 보여줄 소비 and shows the tilt as it moves', async ({
  page,
}) => {
  const owner = await registerSyntheticAccount(page.request, '기울기 사용자');
  await openLedger(page, owner.personalGroupId);
  await editWidget(page, '이번 달, 우리의 소비', {});
  const inspector = page.locator('.inspector');

  const look = inspector.getByRole('group', { name: '모양', exact: true });
  const spending = inspector.getByRole('group', { name: '보여줄 소비', exact: true });
  await expect(look.getByLabel('제목', { exact: true })).toBeVisible();
  await expect(spending.getByRole('combobox', { name: '소비 기간', exact: true })).toBeVisible();

  const tilt = look.getByRole('slider');
  await tilt.fill('5');
  await expect(look.locator('output')).toHaveText('5°');
  await expect(tilt).toHaveAttribute('aria-valuetext', '5도');

  await page.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
  await editWidget(page, '이번 달의 작은 약속', {});
  await expect(inspector.getByRole('group', { name: '보여줄 소비', exact: true })).toHaveCount(0);
});

test('the handwriting face loads from our own origin, and only where handwriting shows', async ({
  page,
}) => {
  const fontRequests: string[] = [];
  const foreignOrigins: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('.woff2')) fontRequests.push(url.origin);
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) foreignOrigins.push(url.origin);
  });

  await page.goto('/');
  await expect(page.getByRole('button', { name: '로그인', exact: true }).first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(fontRequests).toEqual([]);

  const owner = await registerSyntheticAccount(page.request, '글꼴 사용자');
  await openLedger(page, owner.personalGroupId);
  await expect(page.locator('.note-content')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.fonts]
          .filter(face => face.family.replace(/['"]/g, '') === 'Gowun Dodum')
          .map(face => face.status),
      ),
    )
    .toEqual(['loaded']);
  expect(new Set(fontRequests)).toEqual(new Set([new URL(page.url()).origin]));
  expect(foreignOrigins).toEqual([]);
});

test('undo is withdrawn once the diary changes some other way than a move', async ({ page }) => {
  const owner = await registerSyntheticAccount(page.request, '되돌리기 철회 사용자');
  await openLedger(page, owner.personalGroupId);
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();

  await page.getByRole('button', { name: '하루하루 쌓이는 기록 삭제', exact: true }).click();
  await expect(page.locator('.undo-bar')).toBeVisible();
  await page.getByRole('combobox', { name: '요소 추가', exact: true }).selectOption('note');
  await expect(page.locator('.undo-bar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '되돌리기', exact: true })).toHaveCount(0);
  expect(await widgetTitles(page)).not.toContain('하루하루 쌓이는 기록');
});

test('the draft card is one line, with where a kept design restores one tap away', async ({
  page,
}) => {
  const owner = await registerSyntheticAccount(page.request, '초안 안내 사용자');
  await openLedger(page, owner.personalGroupId);
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  const card = page.getByRole('region', { name: '디자인 초안 보관', exact: true });

  await expect(
    card.getByText('같은 계정·가계부에서만 복원할 수 있어요', { exact: false }),
  ).toBeHidden();
  await card.getByText('이 기기에 7일간 암호화 보관해요', { exact: true }).click();
  await expect(
    card.getByText('서버의 디자인은 저장하기 전까지 그대로예요', { exact: false }),
  ).toBeVisible();
});
