import { expect, type Locator } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { registerNeverAgreed, signIn, syntheticAccount } from './helpers/account-screens';
import { tap } from './helpers/app';
import { androidAppOrigin, deviceRunFilePath, isolatedServerPort } from './helpers/device-settings';
import {
  attachPhoneScreen,
  redirectPhoneApi,
  test as deviceTest,
  type PhoneSession,
} from './helpers/phone-session';
import { startTestServer } from './helpers/test-server';
import {
  statementContents,
  unorderedRowDifferences,
  type StatementFile,
  type StatementRow,
} from './helpers/statements';

// Real statement merchants never reach a server that holds the Jev key: this spec runs the phone against a keyless
// server on a ledger of its own, and teardown erases that ledger with the run's other files.
const test = deviceTest.extend<Record<never, never>, { statementsLedger: string }>({
  statementsLedger: [
    async ({ phone }, provideLedger) => {
      const databasePath = deviceRunFilePath(phone.settings.databasePath, 'statements');
      const server = await startTestServer({
        port: isolatedServerPort,
        databasePath,
        logPath: deviceRunFilePath(phone.settings.databasePath, 'isolatedServerLog'),
      });
      try {
        const redirect = await redirectPhoneApi(phone, isolatedServerPort);
        try {
          await phone.relaunch();
          await provideLedger(databasePath);
        } finally {
          await redirect.restore();
          await phone.relaunch();
        }
      } finally {
        await server.stop();
      }
    },
    { scope: 'worker', auto: true },
  ],
});

// One synthetic account imports the user's real card statements in order. Not serial: a refused statement must
// not hide the restart check, and a fresh worker reconnects to the same signed-in app.
test.describe.configure({ mode: 'default' });

const account = syntheticAccount('기기 시험');
const partTimeoutMs = 360000;

const savedTransactionSchema = z.object({
  merchant: z.string(),
  amount: z.number(),
  date: z.string(),
  issuer: z.string(),
  kind: z.string(),
});

function savedPurchases(databasePath: string, issuer: string): StatementRow[] {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return database
      .prepare('SELECT payload FROM transactions')
      .all()
      .map(row => savedTransactionSchema.parse(JSON.parse(String(row.payload))))
      .filter(transaction => transaction.issuer === issuer && transaction.kind === 'purchase')
      .map(transaction => ({
        merchant: transaction.merchant,
        amountWon: transaction.amount,
        date: transaction.date,
      }));
  } finally {
    database.close();
  }
}

/** The first line and the locator of a failure: what broke and where, without the values it compared. */
function failureSummary(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const lines = error.message.split('\n');
  return [
    lines[0],
    ...lines.filter(line => line.trim().startsWith('Locator:')).map(line => line.trim()),
  ].join(' ');
}

const sum = (rows: readonly StatementRow[]) =>
  rows.reduce((total, row) => total + row.amountWon, 0);

test('signs a synthetic account in on the installed app', async ({ onPhone }) => {
  // Never agreed to categorization: real statement merchants are not even offered to the keyless server.
  await registerNeverAgreed(
    { baseUrl: `http://127.0.0.1:${isolatedServerPort}`, appOrigin: androidAppOrigin },
    account,
  );
  // This replaces the phone's session cookie: after the run the user signs in to their own account again.
  await signIn(onPhone, account);
  await expect(onPhone.page().getByText('첫 소비 기록을 기다리고 있어요')).toBeVisible();
});

test('opens every tab', async ({ phone }) => {
  const page = phone.page();
  const { adb } = phone;
  const tabs: Array<[string, string]> = [
    ['함께 쓰기', '함께 쓰는 사람들'],
    ['소비 내역', '아직 비어 있는 첫 페이지'],
    ['분류 확인', '모두 확인했어요'],
    ['소비 이야기', '우리의 소비, 궁금한 게 있나요?'],
    ['나의 다이어리', '이번 달 합계'],
  ];
  for (const [tab, content] of tabs) {
    await tap(adb, page.getByRole('button', { name: tab, exact: true }).first());
    await expect(page.getByText(content).first()).toBeVisible();
  }
});

/** Open the import dialog on one part of this statement and return it with the number of parts the app made. */
async function openStatementPart(
  phone: PhoneSession,
  statement: StatementFile,
  part: number,
): Promise<{ dialog: Locator; parts: number }> {
  const page = phone.page();
  const { adb } = phone;

  // A banner from the previous save would satisfy the next save's success check before that save lands.
  const banner = page.getByRole('button', { name: '알림 닫기', exact: true });
  if (await banner.isVisible()) await tap(adb, banner);

  await tap(adb, page.getByRole('button', { name: '소비 가져오기', exact: true }).first());
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles({
    name: statement.name,
    mimeType: 'application/vnd.ms-excel',
    buffer: statement.bytes,
  });

  const fileError = dialog.getByRole('alert');
  const headerSelect = dialog.getByRole('combobox', { name: '열 제목이 있는 행', exact: true });
  await expect(headerSelect.or(fileError).first()).toBeVisible({ timeout: 30000 });
  if (await fileError.isVisible())
    throw new Error(`the app refused the file: ${await fileError.innerText()}`);

  const partSelect = dialog.getByRole('combobox', { name: '가져올 묶음', exact: true });
  const parts = (await partSelect.count()) ? await partSelect.locator('option').count() : 1;
  if (part > 0) await partSelect.selectOption(String(part));
  await expect(dialog.locator('.draft')).toHaveCount(0);
  return { dialog, parts };
}

/** Map the open part's columns on the phone, preview its purchases, save them, and return what the preview showed. */
async function importOpenPart(
  phone: PhoneSession,
  {
    dialog,
    statement,
    issuer,
    part,
  }: { dialog: Locator; statement: StatementFile; issuer: string; part: number },
): Promise<StatementRow[]> {
  const page = phone.page();
  const { adb } = phone;

  const { headerRow, dateColumn, merchantColumn, amountColumn, shortDateYear } = statement.layout;
  // Only the first part keeps the rows above the labels; later parts start with the label row.
  await expect(
    dialog.getByRole('combobox', { name: '열 제목이 있는 행', exact: true }),
  ).toHaveValue(String(part ? 0 : headerRow));
  // Real statements never go to Jev: choose the columns from the known layout instead of asking for a suggestion.
  await dialog
    .getByRole('combobox', { name: '가맹점 열', exact: true })
    .selectOption(String(merchantColumn + 1));
  await dialog
    .getByRole('combobox', { name: '이용금액 열', exact: true })
    .selectOption(String(amountColumn + 1));
  await dialog
    .getByRole('combobox', { name: '거래 날짜 열', exact: true })
    .selectOption(String(dateColumn + 1));

  if (shortDateYear)
    await dialog
      .getByLabel('연도가 없는 날짜에 적용할 연도', { exact: true })
      .fill(String(shortDateYear));
  await tap(adb, dialog.getByRole('button', { name: '다음', exact: true }));
  const signSelection = dialog.getByLabel('금액 부호별 행 선택', { exact: true });
  if (await signSelection.count()) await signSelection.selectOption('positive');
  else
    await tap(
      adb,
      dialog.getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true }),
    );
  await expect(
    dialog.getByText('한 번에 100건까지 가져올 수 있어요.', { exact: false }),
    'more rows in one part than one preview takes',
  ).toHaveCount(0);
  await tap(adb, dialog.getByRole('button', { name: '다음', exact: true }));
  await dialog.getByLabel('이 표의 카드사', { exact: true }).fill(issuer);
  await dialog
    .getByRole('combobox', { name: '선택한 행의 거래 종류', exact: true })
    .selectOption('purchase');
  await tap(
    adb,
    dialog.getByLabel(
      '선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.',
      { exact: true },
    ),
  );
  await tap(adb, dialog.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }));

  const drafts = dialog.locator('.draft');
  await expect(drafts.first()).toBeVisible({ timeout: 60000 });
  const previewed = await drafts.evaluateAll(rows =>
    rows.map(row => ({
      merchant: row.querySelector<HTMLInputElement>('label input:not([type])')?.value ?? '',
      amountWon: Number(
        row.querySelector<HTMLInputElement>('.amount-field input')?.value.replace(/,/g, ''),
      ),
      date: row.querySelector<HTMLInputElement>('input[type=date]')?.value ?? '',
    })),
  );

  await tap(adb, dialog.getByText('한 번에 바꾸기', { exact: true }));
  const bulkTools = dialog.locator('.bulk-tools');
  for (const select of await bulkTools.locator('select').filter({ hasText: account.name }).all())
    await select.selectOption({ label: account.name });
  await tap(adb, dialog.getByRole('button', { name: '전체 내역에 적용' }));
  await tap(adb, dialog.getByRole('button', { name: `확인한 내역 ${previewed.length}건 등록` }));
  const duplicateReview = dialog.getByText('같은 결제인지 확인하세요');
  await expect(async () => {
    if (await duplicateReview.isVisible()) return;
    await expect(dialog).toBeHidden({ timeout: 1000 });
  }).toPass({ timeout: 60000 });
  if (await duplicateReview.isVisible()) {
    // Every line of a statement is its own charge, even when two share a date and amount.
    for (const choices of await dialog
      .getByRole('radiogroup', { name: '중복 처리', exact: true })
      .all())
      await tap(adb, choices.getByRole('radio', { name: '별도 결제 · 새로 기록', exact: true }));
    await tap(adb, dialog.getByRole('button', { name: '중복 확인 후 저장', exact: true }));
    await expect(dialog).toBeHidden({ timeout: 60000 });
  }
  await expect(page.getByText(/^소비를 가져왔어요\.|^새 소비 \d+건을 등록/)).toBeVisible();
  return previewed;
}

test('imports every purchase of each real card statement exactly', async ({
  phone,
  statementsLedger,
}, testInfo) => {
  const failures: string[] = [];
  for (const [index, statement] of phone.statements.entries()) {
    // Each statement is checked on its own so one refused file does not hide what the other shows.
    await test.step(statement.name, async () => {
      const issuer = `명세서 ${index + 1}`;
      try {
        const { transactions, rowsWithoutMerchant } = statementContents(statement);
        if (rowsWithoutMerchant.length)
          testInfo.annotations.push({
            type: `${statement.name} rows without a merchant`,
            description: rowsWithoutMerchant.join(', '),
          });
        const purchases = transactions.filter(row => row.amountWon > 0);
        if (!purchases.length)
          throw new Error('the statement yields no purchases under its recorded layout');
        const previewed: StatementRow[] = [];
        for (let part = 0, parts = 1; part < parts; part++) {
          testInfo.setTimeout(testInfo.timeout + partTimeoutMs);
          const opened = await openStatementPart(phone, statement, part);
          parts = opened.parts;
          previewed.push(
            ...(await importOpenPart(phone, { dialog: opened.dialog, statement, issuer, part })),
          );
        }
        const previewDifferences = unorderedRowDifferences(purchases, previewed);
        if (previewDifferences.length)
          throw new Error(`preview differs from the statement: ${previewDifferences.join('; ')}`);
        const saved = savedPurchases(statementsLedger, issuer);
        const savedDifferences = unorderedRowDifferences(purchases, saved);
        if (savedDifferences.length)
          throw new Error(
            `saved ledger differs from the statement: ${savedDifferences.join('; ')}`,
          );
        if (sum(saved) !== sum(purchases))
          throw new Error('saved total differs from the statement total');
      } catch (error) {
        failures.push(`${statement.name}: ${failureSummary(error)}`);
        await attachPhoneScreen(phone, testInfo, `${statement.name}-screen`);
        const close = phone.page().getByRole('button', { name: '가져오기 닫기', exact: true });
        if (await close.isVisible()) await tap(phone.adb, close);
        const discard = phone
          .page()
          .getByRole('button', { name: '보관하지 않고 닫기', exact: true });
        // Only a sheet still showing unkept read rows asks; one that closed outright never shows it.
        const asked = await discard
          .waitFor({ state: 'visible', timeout: 5000 })
          .then(() => true)
          .catch(() => false);
        if (asked) await tap(phone.adb, discard);
      }
    });
  }
  expect(failures).toEqual([]);
});

test('keeps the session and the imported spending after the app restarts', async ({ phone }) => {
  const page = await phone.relaunch();
  const { adb } = phone;
  await expect(page.getByText('이번 달 합계')).toBeVisible({ timeout: 30000 });
  await tap(adb, page.getByRole('button', { name: '소비 내역', exact: true }).first());
  await expect(page.locator('.month-heading h2')).toBeVisible();
  await expect(page.getByText('아직 비어 있는 첫 페이지')).toHaveCount(0);
});
