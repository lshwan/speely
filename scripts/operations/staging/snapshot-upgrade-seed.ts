import { parseArgs } from 'node:util';
import { readKeptAccounts } from '../../../tests/acceptance/helpers/kept-accounts';
import { stagingSettings } from './staging-run';
import {
  readAccountViews,
  signInKeptAccount,
  writeUpgradeSnapshot,
  type SnapshotAccount,
} from './upgrade-seed';

// Before the switch: reads what the previous release's apps stored for every account the seeding cases kept,
// and keeps the session that read it, for the same read after the switch.
const { values } = parseArgs({ options: { accounts: { type: 'string' } }, strict: true });
if (!values.accounts) throw new Error('Name the kept accounts file with --accounts');

const settings = stagingSettings(process.env);

const snapshot: SnapshotAccount[] = [];

for (const account of await readKeptAccounts(values.accounts)) {
  const session = await signInKeptAccount(settings.origin, account);
  const { views } = await readAccountViews(session, account.email);
  snapshot.push({
    email: account.email,
    session: { cookie: session.cookie, csrf: session.csrf },
    views,
  });
}

await writeUpgradeSnapshot(settings, { accounts: snapshot });

console.log(
  JSON.stringify({
    accounts: snapshot.length,
    views: snapshot.reduce((count, account) => count + Object.keys(account.views).length, 0),
  }),
);
