import { join } from 'node:path';
import { readKeptAccounts } from '../../../tests/acceptance/helpers/kept-accounts';
import { stagingSettings } from './staging-run';
import {
  readAccountViews,
  signInKeptAccount,
  upgradeAccountsFile,
  writeUpgradeSnapshot,
  type AccountViews,
} from './upgrade-seed';

// Before the switch: reads what the previous release's apps stored for every account the seeding cases kept.
const settings = stagingSettings(process.env);

const accounts = await readKeptAccounts(join(settings.runDirectory, upgradeAccountsFile));

const snapshot: AccountViews[] = [];

for (const account of accounts)
  snapshot.push(await readAccountViews(await signInKeptAccount(settings.origin, account), account));

await writeUpgradeSnapshot(settings, { accounts: snapshot });

console.log(
  JSON.stringify({
    accounts: snapshot.length,
    views: snapshot.reduce((count, account) => count + Object.keys(account.views).length, 0),
  }),
);
