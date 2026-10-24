import type { SyntheticCardFile } from '../../../scripts/device/ios/ios-file-fixture';
import { signInByApi } from '../helpers/account-api';
import { expect, test, type AcceptanceSimulator } from '../helpers/ios-acceptance-test';
import { merchantAmounts, savedTransactions } from '../helpers/ios-saved-records';
import type { AccountRegistry } from '../helpers/synthetic-accounts';

// Synthetic card files picked in the iOS Files app and read through the deployment: text in two encodings, CSV,
// workbooks around their two purchases (테스트식당 9,000원 and 다정카페 5,000원) and the encrypted import drafts.

/** One file import as the iOS File Tester; a draft case edits 테스트식당 to 9,100원 before it saves. */
async function importAndCheck(
  {
    onSimulator,
    accounts,
    origin,
  }: {
    onSimulator: AcceptanceSimulator;
    accounts: AccountRegistry;
    origin: string;
  },
  {
    method,
    file,
    restaurantWon,
  }: {
    method: string;
    file: SyntheticCardFile;
    restaurantWon: 9000 | 9100;
  },
): Promise<void> {
  const account = accounts.create('iOS File Tester');
  await onSimulator.runAppTest({ method, account, file });

  const session = await signInByApi(origin, account);
  const transactions = await savedTransactions(session);
  expect(merchantAmounts(transactions)).toEqual(['다정카페:5000', `테스트식당:${restaurantWon}`]);
  for (const transaction of transactions)
    expect(transaction).toMatchObject({
      ownerId: session.userId,
      source: 'file',
      kind: 'purchase',
    });
}

test('[I10] imports a UTF-8 card text file from the iOS Files app through Jev', async ({
  onSimulator,
  accounts,
  target,
}) => {
  await importAndCheck(
    { onSimulator, accounts, origin: target.origin },
    {
      method: 'testNativeFileImport',
      file: { type: 'text', encoding: 'utf8' },
      restaurantWon: 9000,
    },
  );
});

test('[I11] imports a UTF-16 card text file from the iOS Files app through Jev', async ({
  onSimulator,
  accounts,
  target,
}) => {
  await importAndCheck(
    { onSimulator, accounts, origin: target.origin },
    {
      method: 'testNativeFileImport',
      file: { type: 'text', encoding: 'utf16le' },
      restaurantWon: 9000,
    },
  );
});

test('[I12] imports a CSV statement from the iOS Files app through its table check', async ({
  onSimulator,
  accounts,
  target,
}) => {
  await importAndCheck(
    { onSimulator, accounts, origin: target.origin },
    { method: 'testNativeCSVImport', file: { type: 'csv' }, restaurantWon: 9000 },
  );
});

test('[I13] keeps an encrypted import draft in the iOS app across a relaunch, and saves it once', async ({
  onSimulator,
  accounts,
  target,
}) => {
  await importAndCheck(
    { onSimulator, accounts, origin: target.origin },
    {
      method: 'testImportDraftRestart',
      file: { type: 'text', encoding: 'utf8' },
      restaurantWon: 9100,
    },
  );
});

test('[I14] imports an XLSX statement in the iOS app with its columns mapped by hand', async ({
  onSimulator,
  accounts,
  target,
}) => {
  await importAndCheck(
    { onSimulator, accounts, origin: target.origin },
    {
      method: 'testNativeTableImport',
      file: { type: 'xlsx', rows: 'purchases-only' },
      restaurantWon: 9000,
    },
  );
});

test('[I15] imports an XLSX statement in the iOS app with categories from Jev', async ({
  onSimulator,
  accounts,
  target,
}) => {
  await importAndCheck(
    { onSimulator, accounts, origin: target.origin },
    {
      method: 'testNativeJevTableImport',
      file: { type: 'xlsx', rows: 'purchases-only' },
      restaurantWon: 9000,
    },
  );
});

test('[I16] selects two rows past a hundred in an XLSX statement in the iOS app, and saves only those', async ({
  onSimulator,
  accounts,
  target,
}) => {
  await importAndCheck(
    { onSimulator, accounts, origin: target.origin },
    {
      method: 'testNativeTableBatch',
      file: { type: 'xlsx', rows: 'hundred-rows-before' },
      restaurantWon: 9000,
    },
  );
});

test('[I17] keeps an encrypted table draft in the iOS app across a relaunch, and saves it once', async ({
  onSimulator,
  accounts,
  target,
}) => {
  await importAndCheck(
    { onSimulator, accounts, origin: target.origin },
    {
      method: 'testNativeTableDraftRestart',
      file: { type: 'xlsx', rows: 'hundred-blank-rows-before' },
      restaurantWon: 9100,
    },
  );
});
