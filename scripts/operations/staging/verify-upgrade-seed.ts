import { join } from 'node:path';
import { readKeptAccounts } from '../../../tests/acceptance/helpers/kept-accounts';
import { stagingSettings } from './staging-run';
import {
  readAccountViews,
  readUpgradeSnapshot,
  signInKeptAccount,
  upgradeAccountsFile,
  upgradeSeedDifferences,
  type AccountViews,
} from './upgrade-seed';

// After the switch: every account the previous release's apps seeded signs in to the candidate, which must
// still show everything the snapshot read before the switch.
const settings = stagingSettings(process.env);

const snapshot = await readUpgradeSnapshot(settings);

const accounts = await readKeptAccounts(join(settings.runDirectory, upgradeAccountsFile));

const current: AccountViews[] = [];

for (const account of accounts)
  current.push(await readAccountViews(await signInKeptAccount(settings.origin, account), account));

// Emails, paths and field names only: the values stay out of the run log.
const differences = upgradeSeedDifferences(snapshot, current);

if (differences.length > 0) {
  console.error(JSON.stringify({ passed: false, differences }));
  process.exitCode = 1;
} else console.log(JSON.stringify({ passed: true, accounts: snapshot.accounts.length }));
