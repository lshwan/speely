// The screen-free seed of a previous release older than the rehearsal's case list
// (previous-release-api-seed.ts). infra/scripts/staging/upgrade.sh runs it in step_previous:
//   npx tsx scripts/operations/staging/seed-previous-release.ts --accounts KEPT_ACCOUNTS_FILE --email-file FILE
// The email file names the account for the snapshot, which must hold it.
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { appendKeptAccounts } from '../../../tests/acceptance/helpers/kept-accounts';
import { seedPreviousReleaseThroughApi } from './previous-release-api-seed';
import { stagingSettings } from './staging-run';

const { values } = parseArgs({
  options: { accounts: { type: 'string' }, 'email-file': { type: 'string' } },
  strict: true,
});
if (!values.accounts || !values['email-file'])
  throw new Error(
    'Name the kept accounts file with --accounts and the email file with --email-file',
  );

const settings = stagingSettings(process.env);

const account = await seedPreviousReleaseThroughApi(settings.origin, new Date());

await appendKeptAccounts(values.accounts, [account]);

await writeFile(values['email-file'], `${account.email}\n`, { mode: 0o600 });

console.log(`previous: seeded ${account.name} through the previous release's API`);
