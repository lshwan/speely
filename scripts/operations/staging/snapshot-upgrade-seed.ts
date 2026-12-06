import { parseArgs } from 'node:util';
import { readKeptAccounts } from '../../../tests/acceptance/helpers/kept-accounts';
import { stagingSettings } from './staging-run';
import { snapshotKeptAccounts, writeUpgradeSnapshot, type RefusedAccounts } from './upgrade-seed';

// Before the switch: reads what the previous release's apps stored for every account the seeding cases kept,
// and keeps the session that read it, for the same read after the switch.
//   npx tsx scripts/operations/staging/snapshot-upgrade-seed.ts --accounts FILE --refused-accounts fail|skip \
//     [--required-email EMAIL]
const refusedAccountsChoices: ReadonlyArray<RefusedAccounts> = Object.freeze(['fail', 'skip']);

const { values } = parseArgs({
  options: {
    accounts: { type: 'string' },
    'refused-accounts': { type: 'string' },
    'required-email': { type: 'string', multiple: true },
  },
  strict: true,
});
if (!values.accounts) throw new Error('Name the kept accounts file with --accounts');
const refusedAccounts = refusedAccountsChoices.find(
  choice => choice === values['refused-accounts'],
);
if (refusedAccounts === undefined) throw new Error('Pass --refused-accounts fail or skip');

const settings = stagingSettings(process.env);

const snapshot = await snapshotKeptAccounts({
  origin: settings.origin,
  accounts: await readKeptAccounts(values.accounts),
  refusedAccounts,
  requiredEmails: values['required-email'] ?? [],
});

for (const { name, reason } of snapshot.skipped)
  console.log(`previous: NOT SNAPSHOTTED ${name}: ${reason}`);

await writeUpgradeSnapshot(settings, { accounts: snapshot.accounts });

console.log(
  JSON.stringify({
    accounts: snapshot.accounts.length,
    skipped: snapshot.skipped.length,
    views: snapshot.accounts.reduce(
      (count, account) => count + Object.keys(account.views).length,
      0,
    ),
  }),
);
