import type { SyntheticCardFile } from '../../../scripts/device/ios/ios-file-fixture';
import { signInByApi } from '../helpers/account-api';
import type { TracedOrigin } from '../helpers/case-traces';
import { expect, test, type AcceptanceSimulator } from '../helpers/ios-acceptance-test';
import {
  expectedImportRows,
  importedRowProblems,
  type ExpectedImport,
  type ImportLayout,
} from '../helpers/ios-imported-rows';
import { savedTransactions } from '../helpers/ios-saved-records';
import type { AccountRegistry } from '../helpers/synthetic-accounts';

// Synthetic card files picked in the iOS Files app and read through the deployment: text in two encodings, CSV,
// workbooks around their two purchases (테스트식당 9,000원 and 다정카페 5,000원) and the encrypted import drafts.

const textLayout: ImportLayout = { type: 'text' };

/** The issuer the table cases' column mapping gives both rows. */
const syntheticIssuers = ['시험카드', '시험카드'] as const;

function tableLayout(issuers: readonly [string, string], firstPurchaseRow: number): ImportLayout {
  return { type: 'table', issuers, firstPurchaseRow };
}

/** One file import as the iOS File Tester, then every field of its two rows read back. */
async function importAndCheck(
  {
    onSimulator,
    accounts,
    api,
  }: { onSimulator: AcceptanceSimulator; accounts: AccountRegistry; api: TracedOrigin },
  { method, file, expected }: { method: string; file: SyntheticCardFile; expected: ExpectedImport },
): Promise<void> {
  const { account, cardFile } = await onSimulator.runAppTest({
    method,
    file,
    prepare: () => ({ account: accounts.create('iOS File Tester') }),
  });
  if (!cardFile) throw new Error(`${method} ran without its card file`);

  const session = await signInByApi(api, account);
  const expectedRows = expectedImportRows(expected, { raw: cardFile.raw, ownerId: session.userId });
  expect(importedRowProblems(await savedTransactions(session), expectedRows)).toEqual([]);
}

test('[I10] imports a UTF-8 card text file from the iOS Files app through Jev', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  await importAndCheck(
    { onSimulator, accounts, api: { origin: target.origin, traces } },
    {
      method: 'testNativeFileImport',
      file: { type: 'text', encoding: 'utf8' },
      expected: { layout: textLayout, restaurantWon: 9000 },
    },
  );
});

test('[I11] imports a UTF-16 card text file from the iOS Files app through Jev', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  await importAndCheck(
    { onSimulator, accounts, api: { origin: target.origin, traces } },
    {
      method: 'testNativeFileImport',
      file: { type: 'text', encoding: 'utf16le' },
      expected: { layout: textLayout, restaurantWon: 9000 },
    },
  );
});

test('[I12] imports a CSV statement from the iOS Files app through its table check', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  await importAndCheck(
    { onSimulator, accounts, api: { origin: target.origin, traces } },
    {
      method: 'testNativeCSVImport',
      file: { type: 'csv' },
      expected: { layout: tableLayout(syntheticIssuers, 2), restaurantWon: 9000 },
    },
  );
});

test('[I13] keeps an encrypted import draft in the iOS app across a relaunch, and saves it once', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  await importAndCheck(
    { onSimulator, accounts, api: { origin: target.origin, traces } },
    {
      method: 'testImportDraftRestart',
      file: { type: 'text', encoding: 'utf8' },
      expected: { layout: textLayout, restaurantWon: 9100 },
    },
  );
});

test('[I14] imports an XLSX statement in the iOS app with its columns mapped by hand and its issuers edited in bulk', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  await importAndCheck(
    { onSimulator, accounts, api: { origin: target.origin, traces } },
    {
      method: 'testNativeTableImport',
      file: { type: 'xlsx', rows: 'purchases-only' },
      expected: { layout: tableLayout(['하나카드', '우리카드'], 2), restaurantWon: 9000 },
    },
  );
});

test('[I15] imports an XLSX statement in the iOS app with categories from Jev', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  await importAndCheck(
    { onSimulator, accounts, api: { origin: target.origin, traces } },
    {
      method: 'testNativeJevTableImport',
      file: { type: 'xlsx', rows: 'purchases-only' },
      expected: { layout: tableLayout(syntheticIssuers, 2), restaurantWon: 9000 },
    },
  );
});

test('[I16] selects two rows past a hundred in an XLSX statement in the iOS app, and saves only those', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  await importAndCheck(
    { onSimulator, accounts, api: { origin: target.origin, traces } },
    {
      method: 'testNativeTableBatch',
      file: { type: 'xlsx', rows: 'hundred-rows-before' },
      expected: { layout: tableLayout(syntheticIssuers, 102), restaurantWon: 9000 },
    },
  );
});

test('[I17] keeps an encrypted table draft in the iOS app across a relaunch, and saves it once', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  await importAndCheck(
    { onSimulator, accounts, api: { origin: target.origin, traces } },
    {
      method: 'testNativeTableDraftRestart',
      file: { type: 'xlsx', rows: 'hundred-blank-rows-before' },
      expected: { layout: tableLayout(syntheticIssuers, 102), restaurantWon: 9100 },
    },
  );
});
