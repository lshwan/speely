import { stagingSettings } from './staging-run';
import {
  readAgainThroughSession,
  readUpgradeSnapshot,
  upgradeSeedDifferences,
  type AccountViews,
} from './upgrade-seed';

// After the switch: every account the previous release's apps seeded, through the session that read it before,
// must still be signed in and still show everything the snapshot read.
const settings = stagingSettings(process.env);

const snapshot = await readUpgradeSnapshot(settings);

const current: AccountViews[] = [];

const signedOut: string[] = [];

for (const account of snapshot.accounts) {
  const read = await readAgainThroughSession(settings.origin, account);
  if (typeof read === 'string') signedOut.push(read);
  else current.push(read);
}

// Emails, paths and field names only: the values stay out of the run log.
const differences = [...signedOut, ...upgradeSeedDifferences(snapshot, current)];

if (differences.length > 0) {
  console.error(JSON.stringify({ passed: false, differences }));
  process.exitCode = 1;
} else console.log(JSON.stringify({ passed: true, accounts: snapshot.accounts.length }));
