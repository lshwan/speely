import { test, expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { e2eDatabasePath, e2eOrigin } from './helpers/e2e-servers';
import { openSettingsSection } from './helpers/settings';
import {
  addWidget,
  confirmReview,
  editPeople,
  editWidget,
  recordManually,
  recordRefund,
  removeWidget,
  renameSharedCategory,
  saveDiary,
  archiveSharedCategory,
  restoreSharedCategory,
} from './helpers/ledger-actions';
import {
  createSharedCategory,
  deleteAccount,
  joinLedger,
  leaveLedger,
  multiContextTimeoutMs,
  newProjectContext,
  openLedger,
  registerSyntheticAccount,
  reloadLedger,
  seedTransactions,
  selectLedger,
  signInAgain,
  syntheticPassword,
  type SyntheticAccount,
} from './helpers/ledger-accounts';
import {
  expectLedgerViews,
  importedRow,
  newDiaryWidgets,
  recordedRow,
  refundRow,
  seoulToday,
  type DiaryWidget,
  type LedgerRow,
} from './helpers/ledger-views';

const today = seoulToday();

const storedRowsSchema = z.array(
  z.object({ id: z.string(), merchant: z.string(), kind: z.string(), revision: z.number() }),
);

function confirmed(row: LedgerRow, change: Partial<LedgerRow> = {}): LedgerRow {
  return { ...row, ...change, status: 'confirmed' };
}

function replaceRow(
  rows: ReadonlyArray<LedgerRow>,
  merchant: string,
  change: (row: LedgerRow) => LedgerRow,
): LedgerRow[] {
  return rows.map(row => (row.merchant === merchant && !row.refund ? change(row) : row));
}

test('unconfirmed suggestions count in totals and bars, and confirming or recategorizing moves exactly that amount on every device and member', async ({
  page,
  browser,
}) => {
  test.setTimeout(multiContextTimeoutMs);
  const owner = await registerSyntheticAccount(page.request, '분류 작성자');
  const partnerContext = await newProjectContext(browser);
  const sameAccountContext = await newProjectContext(browser);

  try {
    const partner = await registerSyntheticAccount(partnerContext.request, '분류 가족');
    const group = owner.personalGroupId;
    await joinLedger(
      { request: page.request, account: owner },
      { request: partnerContext.request, account: partner },
      group,
    );
    await seedTransactions(page.request, {
      writer: owner,
      groupId: group,
      rows: [
        { merchant: '점심식당', amount: 12000, category: '식비' },
        { merchant: '동네카페', amount: 4500, category: '카페' },
      ],
    });
    await openLedger(page, group);
    await recordManually(page, { merchant: '서점', amountWon: 8000, category: '문화' });

    let rows: LedgerRow[] = [
      importedRow(owner.name, { merchant: '점심식당', amountWon: 12000, category: '식비' }),
      importedRow(owner.name, { merchant: '동네카페', amountWon: 4500, category: '카페' }),
      recordedRow(owner.name, { merchant: '서점', amountWon: 8000, category: '문화' }),
    ];

    // Suggested rows count in every total and bar; the total widget says how many are unconfirmed.
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });

    const partnerPage = await partnerContext.newPage();
    await openLedger(partnerPage, group);
    // A member reviews only their own rows, yet the shared total counts the owner's two suggestions.
    await expectLedgerViews(partnerPage, { state: { rows }, viewer: partner.name });

    await confirmReview(page, '동네카페');
    rows = replaceRow(rows, '동네카페', row => confirmed(row));
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });

    // 12,000원 leaves the 식비 bar and joins 카페; the total stays the same.
    await confirmReview(page, '점심식당', '카페');
    rows = replaceRow(rows, '점심식당', row => confirmed(row, { category: '카페' }));
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });
    await reloadLedger(page);
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });

    await signInAgain(sameAccountContext.request, owner);
    const secondDevice = await sameAccountContext.newPage();
    await openLedger(secondDevice, group);
    await expectLedgerViews(secondDevice, { state: { rows }, viewer: owner.name });

    await reloadLedger(partnerPage);
    await expectLedgerViews(partnerPage, { state: { rows }, viewer: partner.name });
  } finally {
    await partnerContext.close();
    await sameAccountContext.close();
  }
});

test('a linked refund nets out of every view for the owner and a partner, and follows its purchase when recategorized', async ({
  page,
  browser,
}) => {
  test.setTimeout(multiContextTimeoutMs);
  const owner = await registerSyntheticAccount(page.request, '환불 작성자');
  const partnerContext = await newProjectContext(browser);

  try {
    const partner = await registerSyntheticAccount(partnerContext.request, '환불 가족');
    const group = owner.personalGroupId;
    await joinLedger(
      { request: page.request, account: owner },
      { request: partnerContext.request, account: partner },
      group,
    );
    await openLedger(page, group);
    await recordManually(page, { merchant: '환불가게', amountWon: 10000, category: '카페' });
    await recordManually(page, { merchant: '옆가게', amountWon: 2000, category: '쇼핑' });
    await recordRefund(page, { merchant: '환불가게', amountWon: 3000 });

    const purchase = recordedRow(owner.name, {
      merchant: '환불가게',
      amountWon: 10000,
      category: '카페',
    });
    let rows: LedgerRow[] = [
      purchase,
      recordedRow(owner.name, { merchant: '옆가게', amountWon: 2000, category: '쇼핑' }),
      refundRow(purchase, { amountWon: 3000 }),
    ];
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });

    const partnerPage = await partnerContext.newPage();
    await openLedger(partnerPage, group);
    await expectLedgerViews(partnerPage, { state: { rows }, viewer: partner.name });

    // A fully refunded category keeps a zero bar rather than disappearing.
    await recordRefund(page, { merchant: '환불가게', amountWon: 7000 });
    rows = [...rows, refundRow(purchase, { amountWon: 7000 })];
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });
    await reloadLedger(partnerPage);
    await expectLedgerViews(partnerPage, { state: { rows }, viewer: partner.name });

    // Moving the purchase to 식비 carries both refunds with it, so neither bar is left with a stray negative.
    const stored = storedRowsSchema.parse(
      await (await page.request.get(`/api/groups/${group}/transactions`)).json(),
    );
    const original = stored.find(row => row.merchant === '환불가게' && row.kind === 'purchase');
    if (!original) throw new Error('The purchase to recategorize is missing');
    expect(
      (
        await page.request.patch(`/api/groups/${group}/transactions/${original.id}`, {
          headers: { origin: e2eOrigin(), 'x-csrf-token': owner.csrf },
          data: {
            revision: original.revision,
            payerId: owner.userId,
            consumerId: owner.userId,
            category: '식비',
            groupCategoryId: null,
          },
        })
      ).status(),
    ).toBe(200);
    rows = rows.map(row => (row.merchant === '환불가게' ? { ...row, category: '식비' } : row));
    await reloadLedger(page);
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });
    await reloadLedger(partnerPage);
    await expectLedgerViews(partnerPage, { state: { rows }, viewer: partner.name });
  } finally {
    await partnerContext.close();
  }
});

/** Files a shared category's rows the way the shared-category tests start: two under it, one under its base category. */
async function seedSharedCategoryLedger(page: Page, owner: SyntheticAccount): Promise<void> {
  const group = owner.personalGroupId;
  const sharedCategoryId = await createSharedCategory(page.request, {
    writer: owner,
    groupId: group,
    name: '아이 간식',
    baseCategory: '식비',
  });

  await seedTransactions(page.request, {
    writer: owner,
    groupId: group,
    rows: [
      {
        merchant: '학교앞 가게',
        amount: 5500,
        category: '식비',
        groupCategoryId: sharedCategoryId,
        classification: 'confirmed',
      },
      { merchant: '분식집', amount: 3000, category: '식비', classification: 'confirmed' },
      { merchant: '문구점', amount: 2000, category: '식비', groupCategoryId: sharedCategoryId },
    ],
  });
}

function sharedCategoryRows(recorder: string, name: string): LedgerRow[] {
  return [
    confirmed(
      importedRow(recorder, {
        merchant: '학교앞 가게',
        amountWon: 5500,
        category: '식비',
        sharedCategory: name,
      }),
    ),
    confirmed(importedRow(recorder, { merchant: '분식집', amountWon: 3000, category: '식비' })),
    importedRow(recorder, {
      merchant: '문구점',
      amountWon: 2000,
      category: '식비',
      sharedCategory: name,
    }),
  ];
}

test("renaming a shared category relabels both members' diaries without regrouping or changing totals", async ({
  page,
  browser,
}) => {
  test.setTimeout(multiContextTimeoutMs);
  const owner = await registerSyntheticAccount(page.request, '카테고리 작성자');
  const partnerContext = await newProjectContext(browser);

  try {
    const partner = await registerSyntheticAccount(partnerContext.request, '카테고리 가족');
    const group = owner.personalGroupId;
    await joinLedger(
      { request: page.request, account: owner },
      { request: partnerContext.request, account: partner },
      group,
    );
    await seedSharedCategoryLedger(page, owner);
    await openLedger(page, group);

    // A shared category is its own bar, apart from the base category it maps to.
    await expectLedgerViews(page, {
      state: { rows: sharedCategoryRows(owner.name, '아이 간식') },
      viewer: owner.name,
    });

    await renameSharedCategory(page, '아이 간식', '학교 간식');
    await expectLedgerViews(page, {
      state: { rows: sharedCategoryRows(owner.name, '학교 간식') },
      viewer: owner.name,
    });

    const partnerPage = await partnerContext.newPage();
    await openLedger(partnerPage, group);
    await expectLedgerViews(partnerPage, {
      state: { rows: sharedCategoryRows(owner.name, '학교 간식') },
      viewer: partner.name,
    });
  } finally {
    await partnerContext.close();
  }
});

test('archiving and restoring a shared category keeps its rows and bar, and confirming into the base category regroups exactly that amount', async ({
  page,
}) => {
  const owner = await registerSyntheticAccount(page.request, '보관 작성자');
  await seedSharedCategoryLedger(page, owner);
  await openLedger(page, owner.personalGroupId);
  const rows = sharedCategoryRows(owner.name, '아이 간식');

  // Archiving keeps history under its name; only the review selector marks it.
  await archiveSharedCategory(page, '아이 간식');
  await expectLedgerViews(page, {
    state: { rows, archivedSharedCategories: ['아이 간식'] },
    viewer: owner.name,
  });
  await reloadLedger(page);
  await expectLedgerViews(page, {
    state: { rows, archivedSharedCategories: ['아이 간식'] },
    viewer: owner.name,
  });

  await restoreSharedCategory(page, '아이 간식');
  await expectLedgerViews(page, { state: { rows }, viewer: owner.name });

  await confirmReview(page, '문구점', '식비');
  await expectLedgerViews(page, {
    state: {
      rows: replaceRow(rows, '문구점', row => confirmed(row, { sharedCategory: undefined })),
    },
    viewer: owner.name,
  });
});

test('a personal rule confirms only matching imports and deleting it sends new ones back to review', async ({
  page,
}) => {
  const owner = await registerSyntheticAccount(page.request, '규칙 작성자');
  const group = owner.personalGroupId;
  await openLedger(page, group);
  await openSettingsSection(page, '나의 분류 규칙');
  await page.getByRole('textbox', { name: '가맹점에 포함된 말', exact: true }).fill('정기주차');
  await page.getByRole('combobox', { name: '분류', exact: true }).selectOption('교통');
  await page.getByRole('button', { name: '분류 규칙 추가', exact: true }).click();
  await expect(page.locator('.rule-row')).toContainText('정기주차');

  await seedTransactions(page.request, {
    writer: owner,
    groupId: group,
    rows: [
      { merchant: '정기주차 월권', amount: 30000 },
      { merchant: '알수없는가게', amount: 1000 },
    ],
  });
  await reloadLedger(page);

  let rows: LedgerRow[] = [
    confirmed(importedRow(owner.name, { merchant: '정기주차 월권', amountWon: 30000 }), {
      category: '교통',
    }),
    importedRow(owner.name, { merchant: '알수없는가게', amountWon: 1000 }),
  ];

  await expectLedgerViews(page, { state: { rows }, viewer: owner.name });

  await openSettingsSection(page, '나의 분류 규칙');
  await page.locator('.rule-row').getByRole('button', { name: '삭제', exact: true }).click();
  await expect(page.locator('.rule-row')).toHaveCount(0);
  await seedTransactions(page.request, {
    writer: owner,
    groupId: group,
    rows: [{ merchant: '정기주차 추가', amount: 2000 }],
  });
  await reloadLedger(page);

  rows = [...rows, importedRow(owner.name, { merchant: '정기주차 추가', amountWon: 2000 })];
  await expectLedgerViews(page, { state: { rows }, viewer: owner.name });
});

test('card holder and spender edits move rows between person-filtered widgets for the recorder and a partner', async ({
  page,
  browser,
}) => {
  test.setTimeout(multiContextTimeoutMs);
  const owner = await registerSyntheticAccount(page.request, '사람 작성자');
  const partnerContext = await newProjectContext(browser);

  try {
    const partner = await registerSyntheticAccount(partnerContext.request, '사람 가족');
    const group = owner.personalGroupId;
    await joinLedger(
      { request: page.request, account: owner },
      { request: partnerContext.request, account: partner },
      group,
    );
    await openLedger(page, group);
    await recordManually(page, { merchant: '가족외식', amountWon: 40000, category: '식비' });
    await recordManually(page, { merchant: '내 커피', amountWon: 5000, category: '카페' });

    const widgets: DiaryWidget[] = [
      ...newDiaryWidgets,
      { kind: 'total', title: '새로운 기록', filter: { spender: partner.name } },
      { kind: 'bars', title: '새로운 기록', filter: { cardHolder: owner.name } },
    ];

    await addWidget(page, '합계');
    await editWidget(page, '새로운 기록', { spender: partner.name });
    await page.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
    await addWidget(page, '차트');
    await page.getByRole('button', { name: '새로운 기록 편집', exact: true }).last().click();
    await page
      .locator('.inspector')
      .getByRole('combobox', { name: '조회할 카드 소유자', exact: true })
      .selectOption({ label: owner.name });
    await saveDiary(page);

    let rows: LedgerRow[] = [
      recordedRow(owner.name, { merchant: '가족외식', amountWon: 40000, category: '식비' }),
      recordedRow(owner.name, { merchant: '내 커피', amountWon: 5000, category: '카페' }),
    ];

    await expectLedgerViews(page, { state: { rows, widgets }, viewer: owner.name });

    // The partner ate out on the owner's card: the spender widget gains exactly 40,000원.
    await editPeople(page, '가족외식', { cardHolder: owner.name, spender: partner.name });
    rows = replaceRow(rows, '가족외식', row => ({ ...row, spender: partner.name }));
    await expectLedgerViews(page, { state: { rows, widgets }, viewer: owner.name });

    // Clearing the card holder takes the row out of the card-holder bars.
    await editPeople(page, '내 커피', { cardHolder: null, spender: owner.name });
    rows = replaceRow(rows, '내 커피', row => ({ ...row, cardHolder: '미확인' }));
    await expectLedgerViews(page, { state: { rows, widgets }, viewer: owner.name });
    await reloadLedger(page);
    await expectLedgerViews(page, { state: { rows, widgets }, viewer: owner.name });

    // The partner's own diary is separate: it shows the new diary with the same rows.
    const partnerPage = await partnerContext.newPage();
    await openLedger(partnerPage, group);
    await expectLedgerViews(partnerPage, { state: { rows }, viewer: partner.name });
  } finally {
    await partnerContext.close();
  }
});

test('widget filters for merchant, recorder, category and period keep exact totals after save and on a second device', async ({
  page,
  browser,
}) => {
  test.setTimeout(multiContextTimeoutMs);
  const owner = await registerSyntheticAccount(page.request, '조건 작성자');
  const group = owner.personalGroupId;
  const lastMonth = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 15))
    .toISOString()
    .slice(0, 10);

  await seedTransactions(page.request, {
    writer: owner,
    groupId: group,
    rows: [
      { merchant: '스타 커피', amount: 4800, category: '카페', classification: 'confirmed' },
      { merchant: '스타 문고', amount: 12000, category: '문화' },
      { merchant: '마을 커피', amount: 3200, category: '카페', classification: 'confirmed' },
      {
        merchant: '지난달 커피',
        amount: 6000,
        category: '카페',
        date: lastMonth,
        classification: 'confirmed',
      },
    ],
  });

  const rows: LedgerRow[] = [
    confirmed(
      importedRow(owner.name, { merchant: '스타 커피', amountWon: 4800, category: '카페' }),
    ),
    importedRow(owner.name, { merchant: '스타 문고', amountWon: 12000, category: '문화' }),
    confirmed(
      importedRow(owner.name, { merchant: '마을 커피', amountWon: 3200, category: '카페' }),
    ),
    confirmed(
      importedRow(owner.name, {
        merchant: '지난달 커피',
        amountWon: 6000,
        category: '카페',
        date: lastMonth,
      }),
    ),
  ];

  await openLedger(page, group);
  await editWidget(page, '이번 달, 우리의 소비', { merchant: '스타' });
  await page.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
  await editWidget(page, '어디에 썼을까?', { category: '카페', period: 'all' });
  await page.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
  await editWidget(page, '최근 소비 영수증', { period: 'last-month' });
  await page.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
  await editWidget(page, '하루하루 쌓이는 기록', { recorder: '나' });
  await saveDiary(page);

  const widgets: DiaryWidget[] = [
    { kind: 'total', title: '이번 달, 우리의 소비', filter: { merchant: '스타' } },
    { kind: 'note', title: '이번 달의 작은 약속' },
    { kind: 'calendar', title: '하루하루 쌓이는 기록', filter: { recorder: owner.name } },
    { kind: 'bars', title: '어디에 썼을까?', filter: { category: '카페', period: 'all' } },
    { kind: 'receipt', title: '최근 소비 영수증', filter: { period: 'last-month' } },
  ];

  await expectLedgerViews(page, { state: { rows, widgets }, viewer: owner.name });
  await reloadLedger(page);
  await expectLedgerViews(page, { state: { rows, widgets }, viewer: owner.name });

  const secondContext = await newProjectContext(browser);

  try {
    await signInAgain(secondContext.request, owner);
    const secondDevice = await secondContext.newPage();
    await openLedger(secondDevice, group);
    await expectLedgerViews(secondDevice, { state: { rows, widgets }, viewer: owner.name });
  } finally {
    await secondContext.close();
  }
});

test("a widget's own definition picks what it counts and what its receipt sums, and every label says which", async ({
  page,
}) => {
  const owner = await registerSyntheticAccount(page.request, '정의 작성자');
  const group = owner.personalGroupId;
  const daysAgo = (days: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
  const seeded = [
    { merchant: '첫째 날 빵집', amount: 4000, category: '식비' as const, date: daysAgo(3) },
    { merchant: '둘째 날 카페', amount: 5500, category: '카페' as const, date: daysAgo(2) },
    { merchant: '셋째 날 카페', amount: 6100, category: '카페' as const, date: daysAgo(1) },
    { merchant: '오늘 마트', amount: 23000, category: '장보기' as const, date: today },
  ];
  await seedTransactions(page.request, {
    writer: owner,
    groupId: group,
    rows: seeded.map(row => ({ ...row, classification: 'confirmed' as const })),
  });
  const rows = seeded.map(row =>
    confirmed(
      importedRow(owner.name, {
        merchant: row.merchant,
        amountWon: row.amount,
        category: row.category,
        date: row.date,
      }),
    ),
  );

  await openLedger(page, group);
  await editWidget(page, '이번 달, 우리의 소비', { period: 'all', measure: '건수' });
  await page.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
  await editWidget(page, '어디에 썼을까?', { period: 'all', measure: '건수' });
  await page.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
  await editWidget(page, '하루하루 쌓이는 기록', { measure: '건수' });
  await page.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
  await editWidget(page, '최근 소비 영수증', {
    period: 'all',
    receiptRows: 2,
    receiptTotal: '보이는 줄만',
  });
  await saveDiary(page);

  const widgets: DiaryWidget[] = [
    { kind: 'total', title: '이번 달, 우리의 소비', filter: { period: 'all' }, measure: 'count' },
    { kind: 'note', title: '이번 달의 작은 약속' },
    { kind: 'calendar', title: '하루하루 쌓이는 기록', measure: 'count' },
    { kind: 'bars', title: '어디에 썼을까?', filter: { period: 'all' }, measure: 'count' },
    {
      kind: 'receipt',
      title: '최근 소비 영수증',
      filter: { period: 'all' },
      receiptRows: 2,
      receiptTotal: 'listed',
    },
  ];
  await expectLedgerViews(page, { state: { rows, widgets }, viewer: owner.name });
  await expect(page.locator('.receipt-total')).toContainText('위 2줄 합계');
  await expect(page.locator('.receipt-total strong')).toHaveText('29,100원');

  await reloadLedger(page);
  await expectLedgerViews(page, { state: { rows, widgets }, viewer: owner.name });
});

test('manual diary design edits add, retitle and remove widgets and the budget gauge tracks the ledger', async ({
  page,
}) => {
  const owner = await registerSyntheticAccount(page.request, '꾸미기 사용자');
  const group = owner.personalGroupId;
  await openLedger(page, group);
  await recordManually(page, { merchant: '장보기마트', amountWon: 30000, category: '장보기' });

  await addWidget(page, '예산');
  await editWidget(page, '새로운 기록', { title: '이번 달 예산', budgetWon: 120000 });
  await page.getByRole('button', { name: '요소 편집 닫기', exact: true }).click();
  await removeWidget(page, '이번 달의 작은 약속');
  await page.getByRole('radio', { name: '초록의 여유', exact: true }).check();
  await saveDiary(page);

  const widgets: DiaryWidget[] = [
    ...newDiaryWidgets.filter(widget => widget.kind !== 'note'),
    { kind: 'gauge', title: '이번 달 예산', budgetWon: 120000 },
  ];

  let rows: LedgerRow[] = [
    recordedRow(owner.name, { merchant: '장보기마트', amountWon: 30000, category: '장보기' }),
  ];
  await expectLedgerViews(page, { state: { rows, widgets }, viewer: owner.name });

  // Spending past the budget caps the gauge at 100%.
  await recordManually(page, { merchant: '큰 장보기', amountWon: 100000, category: '장보기' });
  rows = [
    ...rows,
    recordedRow(owner.name, { merchant: '큰 장보기', amountWon: 100000, category: '장보기' }),
  ];
  await expectLedgerViews(page, { state: { rows, widgets }, viewer: owner.name });

  await reloadLedger(page);
  await expect(page.locator('.app')).toHaveClass(/theme-sage/);
  await expectLedgerViews(page, { state: { rows, widgets }, viewer: owner.name });
});

test('a member who leaves stops filtering the diary and is cleared from the rows they were on', async ({
  page,
  browser,
}) => {
  test.setTimeout(multiContextTimeoutMs);
  const owner = await registerSyntheticAccount(page.request, '남는 작성자');
  const partnerContext = await newProjectContext(browser);

  try {
    const partner = await registerSyntheticAccount(partnerContext.request, '떠나는 가족');
    const group = owner.personalGroupId;
    await joinLedger(
      { request: page.request, account: owner },
      { request: partnerContext.request, account: partner },
      group,
    );
    await seedTransactions(partnerContext.request, {
      writer: partner,
      groupId: group,
      rows: [
        { merchant: '가족이 산 것', amount: 7000, category: '쇼핑', classification: 'confirmed' },
      ],
    });
    await openLedger(page, group);
    await recordManually(page, { merchant: '함께 저녁', amountWon: 20000, category: '식비' });
    await editPeople(page, '함께 저녁', { cardHolder: partner.name, spender: partner.name });
    await editWidget(page, '이번 달, 우리의 소비', { spender: partner.name });
    await saveDiary(page);

    const partnerRow = confirmed(
      importedRow(partner.name, { merchant: '가족이 산 것', amountWon: 7000, category: '쇼핑' }),
    );
    const dinner = {
      ...recordedRow(owner.name, { merchant: '함께 저녁', amountWon: 20000, category: '식비' }),
      cardHolder: partner.name,
      spender: partner.name,
    };
    const filtered: DiaryWidget[] = [
      { kind: 'total', title: '이번 달, 우리의 소비', filter: { spender: partner.name } },
      ...newDiaryWidgets.slice(1),
    ];
    await expectLedgerViews(page, {
      state: { rows: [partnerRow, dinner], widgets: filtered },
      viewer: owner.name,
    });

    await leaveLedger(partnerContext.request, partner, group);
    await reloadLedger(page);

    // The leaver's own rows stay in the ledger under 공유 멤버; the owner's rows and diary forget them.
    const afterLeaving: LedgerRow[] = [
      { ...partnerRow, recorder: '공유 멤버' },
      { ...dinner, cardHolder: '미확인', spender: '미확인' },
    ];
    await expectLedgerViews(page, { state: { rows: afterLeaving }, viewer: owner.name });
  } finally {
    await partnerContext.close();
  }
});

test('a partner who deletes their account takes their own rows out of the shared totals', async ({
  page,
  browser,
}) => {
  test.setTimeout(multiContextTimeoutMs);
  const owner = await registerSyntheticAccount(page.request, '남는 주인');
  const partnerContext = await newProjectContext(browser);

  try {
    const partner = await registerSyntheticAccount(partnerContext.request, '탈퇴 가족');
    const group = owner.personalGroupId;
    await joinLedger(
      { request: page.request, account: owner },
      { request: partnerContext.request, account: partner },
      group,
    );
    await seedTransactions(partnerContext.request, {
      writer: partner,
      groupId: group,
      rows: [{ merchant: '탈퇴자 장보기', amount: 9000, category: '장보기' }],
    });
    await openLedger(page, group);
    await recordManually(page, { merchant: '주인 장보기', amountWon: 11000, category: '장보기' });
    await editPeople(page, '주인 장보기', { cardHolder: owner.name, spender: partner.name });

    const ownerRow = {
      ...recordedRow(owner.name, { merchant: '주인 장보기', amountWon: 11000, category: '장보기' }),
      spender: partner.name,
    };
    await expectLedgerViews(page, {
      state: {
        rows: [
          ownerRow,
          importedRow(partner.name, {
            merchant: '탈퇴자 장보기',
            amountWon: 9000,
            category: '장보기',
          }),
        ],
      },
      viewer: owner.name,
    });

    await deleteAccount(partnerContext.request, partner);
    await reloadLedger(page);
    await expectLedgerViews(page, {
      state: { rows: [{ ...ownerRow, spender: '미확인' }] },
      viewer: owner.name,
    });
  } finally {
    await partnerContext.close();
  }
});

test('switching ledgers leaves no rows, totals or review count from the other ledger', async ({
  page,
  browser,
}) => {
  test.setTimeout(multiContextTimeoutMs);
  const member = await registerSyntheticAccount(page.request, '두 가계부 사용자');
  const ownerContext = await newProjectContext(browser);

  try {
    const owner = await registerSyntheticAccount(ownerContext.request, '다른 가계부 주인');
    const sharedGroup = owner.personalGroupId;
    await joinLedger(
      { request: ownerContext.request, account: owner },
      { request: page.request, account: member },
      sharedGroup,
    );
    await seedTransactions(page.request, {
      writer: member,
      groupId: member.personalGroupId,
      rows: [
        { merchant: '내 장보기', amount: 10000, category: '장보기', classification: 'confirmed' },
        { merchant: '내 대기', amount: 2000 },
      ],
    });
    await seedTransactions(ownerContext.request, {
      writer: owner,
      groupId: sharedGroup,
      rows: [{ merchant: '공유 택시', amount: 7000, category: '교통' }],
    });

    const personal: LedgerRow[] = [
      confirmed(
        importedRow(member.name, { merchant: '내 장보기', amountWon: 10000, category: '장보기' }),
      ),
      importedRow(member.name, { merchant: '내 대기', amountWon: 2000 }),
    ];

    const shared: LedgerRow[] = [
      importedRow(owner.name, { merchant: '공유 택시', amountWon: 7000, category: '교통' }),
    ];

    await openLedger(page, member.personalGroupId);
    await expectLedgerViews(page, { state: { rows: personal }, viewer: member.name });
    await selectLedger(page, sharedGroup);
    await expectLedgerViews(page, { state: { rows: shared }, viewer: member.name });
    await reloadLedger(page);
    await expectLedgerViews(page, { state: { rows: shared }, viewer: member.name });
    await selectLedger(page, member.personalGroupId);
    await expectLedgerViews(page, { state: { rows: personal }, viewer: member.name });
  } finally {
    await ownerContext.close();
  }
});

test('a diary month follows Seoul time, not UTC, on both sides of midnight', async ({ page }) => {
  const owner = await registerSyntheticAccount(page.request, '월 경계 사용자');
  const group = owner.personalGroupId;

  await seedTransactions(page.request, {
    writer: owner,
    groupId: group,
    rows: [
      {
        merchant: '11월 마지막 날',
        amount: 5000,
        category: '카페',
        date: '2026-11-30',
        classification: 'confirmed',
      },
      {
        merchant: '12월 첫날',
        amount: 7000,
        category: '식비',
        date: '2026-12-01',
        classification: 'confirmed',
      },
    ],
  });

  const rows: LedgerRow[] = [
    confirmed(
      importedRow(owner.name, {
        merchant: '11월 마지막 날',
        amountWon: 5000,
        category: '카페',
        date: '2026-11-30',
      }),
    ),
    confirmed(
      importedRow(owner.name, {
        merchant: '12월 첫날',
        amountWon: 7000,
        category: '식비',
        date: '2026-12-01',
      }),
    ),
  ];

  // 00:30 on December 1st in Seoul is still November 30th in UTC.
  const afterMidnight = new Date('2026-11-30T15:30:00Z');
  await page.clock.setFixedTime(afterMidnight);
  await openLedger(page, group);
  await expect(page.locator('.calendar-month')).toContainText('2026년 12월');
  await expectLedgerViews(page, { state: { rows }, viewer: owner.name, now: afterMidnight });

  await editWidget(page, '어디에 썼을까?', { period: 'last-month' });
  await saveDiary(page);
  const widgets = newDiaryWidgets.map(widget =>
    widget.kind === 'bars' ? { ...widget, filter: { period: 'last-month' as const } } : widget,
  );
  await expectLedgerViews(page, {
    state: { rows, widgets },
    viewer: owner.name,
    now: afterMidnight,
  });

  // 23:59 on November 30th in Seoul: December has not started, and last month is October.
  const beforeMidnight = new Date('2026-11-30T14:59:00Z');
  await page.clock.setFixedTime(beforeMidnight);
  await reloadLedger(page);
  await expect(page.locator('.calendar-month')).toContainText('2026년 11월');
  await expectLedgerViews(page, {
    state: { rows, widgets },
    viewer: owner.name,
    now: beforeMidnight,
  });
});

test('a restored backup shows the same ledger and diary as when it was taken', async ({ page }) => {
  const { Store } = await import('../../server/store');
  const { createApp } = await import('../../server/app');
  const { createEncryptedBackup, restoreEncryptedBackup } =
    await import('../../server/backup/backup');

  const owner = await registerSyntheticAccount(page.request, '복원 사용자');
  const group = owner.personalGroupId;
  const seeded = await seedTransactions(page.request, {
    writer: owner,
    groupId: group,
    rows: [
      { merchant: '복원마트', amount: 15000, category: '장보기', classification: 'confirmed' },
      { merchant: '복원대기', amount: 2500 },
    ],
  });
  await seedTransactions(page.request, {
    writer: owner,
    groupId: group,
    rows: [
      {
        merchant: '복원마트',
        amount: 5000,
        kind: 'refund',
        category: '장보기',
        refundOf: seeded[0].id,
        classification: 'confirmed',
      },
    ],
  });
  await openLedger(page, group);

  await addWidget(page, '예산');
  await editWidget(page, '새로운 기록', { budgetWon: 50000 });
  await page.getByRole('radio', { name: '조용한 밤', exact: true }).check();
  await saveDiary(page);

  const purchase = confirmed(
    importedRow(owner.name, { merchant: '복원마트', amountWon: 15000, category: '장보기' }),
  );
  const atBackup = {
    rows: [
      purchase,
      refundRow(purchase, { amountWon: 5000 }),
      importedRow(owner.name, { merchant: '복원대기', amountWon: 2500 }),
    ],
    widgets: [
      ...newDiaryWidgets,
      { kind: 'gauge' as const, title: '새로운 기록', budgetWon: 50000 },
    ],
  };

  await expectLedgerViews(page, { state: atBackup, viewer: owner.name });

  const key = randomBytes(32);
  const archive = test.info().outputPath('ledger.speely');
  const restoredPath = test.info().outputPath('restored.sqlite');
  await createEncryptedBackup(e2eDatabasePath(), archive, key);
  // A purchase after the backup must not appear in the restored ledger.
  await seedTransactions(page.request, {
    writer: owner,
    groupId: group,
    rows: [{ merchant: '백업 이후', amount: 900, classification: 'confirmed' }],
  });
  await restoreEncryptedBackup(archive, restoredPath, key);

  const store = await Store.openSqlite(restoredPath);
  const { app } = await createApp({ store, origins: [e2eOrigin()] });
  // The browser keeps sockets it opened here but never sent a request on, and close waits on them.
  app.addHook('preClose', async () => {
    app.server.closeAllConnections();
  });

  try {
    const restoredOrigin = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.route('**/api/**', route =>
      route.continue({ url: route.request().url().replace(e2eOrigin(), restoredOrigin) }),
    );

    // Restoring revokes every session, so the owner signs in again.
    await page.goto('/');
    await page.getByLabel('이메일', { exact: true }).fill(owner.email);
    await page.getByLabel('비밀번호', { exact: true }).fill(syntheticPassword);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await expect(page.locator('.app')).toHaveClass(/theme-midnight/);
    await expectLedgerViews(page, { state: atBackup, viewer: owner.name });
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await app.close();
    await store.close();
  }
});

test('a new ledger starts with every view empty', async ({ page }) => {
  const owner = await registerSyntheticAccount(page.request, '빈 가계부 사용자');
  await openLedger(page, owner.personalGroupId);
  await expectLedgerViews(page, { state: { rows: [] }, viewer: owner.name });
});
