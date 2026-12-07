import { agreeToCategorySuggestions, showSignUp } from './helpers/registration';
import { test, expect } from '@playwright/test';
import { e2eDatabasePath } from './helpers/e2e-servers';
import {
  importTransactions,
  listTransactions,
  updateTransactionPeople,
} from '../../server/ledger/service';
import type { TransactionInput } from '../../domain/contracts';
import { createInvite, joinLedger } from '../../server/groups/service';

test('real on-device design behind the Jev guard edits a diary and Jev answers an authorized expense question', async ({
  page,
}) => {
  test.skip(
    process.env.SPEELY_REAL_MODEL !== '1',
    'Requires SPEELY_REAL_MODEL=1 with the device GGUF in .models (design); the guard and chat ask the real Jev.',
  );
  test.setTimeout(600000);
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('실모델테스터');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`real-model-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await agreeToCategorySuggestions(page);
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('스타벅스');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('5500');
  await page.getByRole('combobox', { name: '카테고리', exact: true }).selectOption('카페');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page
    .getByRole('textbox', { name: '원하는 다이어리 디자인', exact: true })
    .fill('복숭아 테마로 바꿔 줘. 기존 요소는 유지해.');
  await page.getByRole('button', { name: '디자인 생성', exact: true }).click();
  await expect(page.locator('.app')).toHaveClass(/theme-peach/, { timeout: 300000 });
  await expect(page.locator('.widget')).toHaveCount(5);
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('저장');

  await page.reload();
  await expect(page.locator('.app')).toHaveClass(/theme-peach/);

  await page.getByRole('button', { name: '소비 이야기', exact: true }).click();
  await page
    .getByRole('textbox', { name: '소비 질문', exact: true })
    .fill('이번 달 내가 카페에서 쓴 돈은 얼마야?');
  await page.getByRole('button', { name: '질문 보내기', exact: true }).click();
  await expect(page.locator('.message.assistant')).toContainText('5,500원', { timeout: 100000 });
  await page.getByRole('button', { name: '다이어리에 담기', exact: true }).click();
  await expect(page.locator('.widget')).toHaveCount(6);
  await expect(
    page.locator('.inspector').getByRole('combobox', { name: '소비 기간', exact: true }),
  ).toHaveValue('this-month');
  await expect(
    page.locator('.inspector').getByRole('combobox', { name: '카테고리', exact: true }),
  ).toHaveValue('카페');
  const me = await (await page.request.get('/api/me')).json();
  await expect(
    page.locator('.inspector').getByRole('combobox', { name: '조회할 실제 소비자', exact: true }),
  ).toHaveValue(me.user.id);
  const addedTitle = await page
    .locator('.inspector')
    .getByLabel('제목', { exact: true })
    .inputValue();
  await page
    .locator('.inspector')
    .getByRole('button', { name: '꾸민 다이어리 저장', exact: true })
    .click();
  await expect(page.getByRole('status')).toContainText('저장');
  await page.reload();
  await expect(page.locator('.widget')).toHaveCount(6);
  const added = page
    .locator('.widget')
    .filter({ has: page.getByRole('heading', { name: addedTitle, exact: true }) })
    .last();
  await expect(added).toContainText('5,500');
  const saved = await (await page.request.get(`/api/groups/${me.groups[0].id}/dashboards`)).json();
  expect(saved[0].document.widgets.at(-1).query).toMatchObject({
    period: 'this-month',
    ownerId: null,
    consumerId: me.user.id,
    category: '카페',
    merchant: null,
  });
  expect(saved[0].document.widgets.at(-1).query.payerId ?? null).toBeNull();

  const { Store } = await import('../../server/store');
  const store = await Store.openSqlite(e2eDatabasePath());

  const spouse = crypto.randomUUID();

  try {
    await store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(spouse, `${spouse}@example.test`, '배우자', 'unused');
    await joinLedger(store, spouse, (await createInvite(store, me.user.id, me.groups[0].id)).token);
    const { seoulDate } = await import('../../domain/ledger');

    const row: TransactionInput = {
      clientId: crypto.randomUUID(),
      merchant: '가족카페',
      issuer: '삼성',
      amount: 9000,
      currency: 'KRW',
      date: seoulDate(new Date()),
      time: '12:00',
      kind: 'purchase',
      installments: 1,
      category: '카페',
      classification: 'confirmed',
      source: 'paste',
      sourceKey: null,
      refundOf: null,
      payerId: me.user.id,
      consumerId: spouse,
    };

    await importTransactions(store, {
      accountId: me.user.id,
      ledgerId: me.groups[0].id,
      transactions: [
        row,
        { ...row, clientId: crypto.randomUUID(), amount: 3000, consumerId: null },
      ],
    });
    const own = (await listTransactions(store, me.user.id, me.groups[0].id)).find(
      transaction => transaction.amount === 5500,
    )!;
    await updateTransactionPeople(store, {
      accountId: me.user.id,
      ledgerId: me.groups[0].id,
      transactionId: own.id,
      revision: own.revision,
      people: {
        payerId: spouse,
        consumerId: me.user.id,
      },
    });
  } finally {
    await store.close();
  }

  await page.reload();
  await page.getByRole('button', { name: '소비 이야기', exact: true }).click();

  await page
    .getByRole('textbox', { name: '소비 질문', exact: true })
    .fill('이번 달 배우자가 카페에서 쓴 돈은 얼마야?');
  const answer = page.waitForResponse(
    response => response.url().endsWith('/chat') && response.request().method() === 'POST',
    { timeout: 120000 },
  );
  await page.getByRole('button', { name: '질문 보내기', exact: true }).click();

  const result = await (await answer).json();
  expect(result.query.consumerId).toBe(spouse);
  expect(result.summary.total).toBe(9000);

  expect(result.query.ownerId).toBeNull();
  expect(result.query.payerId ?? null).toBeNull();

  await expect(page.locator('.message.assistant')).toContainText('9,000원');
  await expect(page.locator('.message.assistant')).toContainText('소비자 미확인 1건');

  await page
    .getByRole('textbox', { name: '소비 질문', exact: true })
    .fill('이번 달 내가 쓴 돈은 얼마야?');
  const ownAnswer = page.waitForResponse(
    response => response.url().endsWith('/chat') && response.request().method() === 'POST',
    { timeout: 120000 },
  );
  await page.getByRole('button', { name: '질문 보내기', exact: true }).click();
  const ownResult = await (await ownAnswer).json();
  expect(ownResult.query).toMatchObject({
    ownerId: null,
    consumerId: me.user.id,
    category: null,
    merchant: null,
  });

  expect(ownResult.query.payerId ?? null).toBeNull();
  expect(ownResult.summary.total).toBe(5500);

  await expect(page.locator('.message.assistant').last()).toContainText('5,500원');

  await page
    .getByRole('textbox', { name: '소비 질문', exact: true })
    .fill('이번 달 내 카드로 쓴 돈은 얼마야?');
  const cardAnswer = page.waitForResponse(
    response => response.url().endsWith('/chat') && response.request().method() === 'POST',
    { timeout: 120000 },
  );
  await page.getByRole('button', { name: '질문 보내기', exact: true }).click();
  const cardResult = await (await cardAnswer).json();
  expect(cardResult.query).toMatchObject({
    ownerId: null,
    payerId: me.user.id,
    category: null,
    merchant: null,
  });

  expect(cardResult.query.consumerId ?? null).toBeNull();
  expect(cardResult.summary.total).toBe(12000);

  await expect(page.locator('.message.assistant').last()).toContainText('12,000원');
});
