import { listTransactions, signIn } from './staging-api';
import { missingTransactions, readStagingRun, stagingSettings } from './staging-run';

// Signs the seeded account in again and checks every seeded transaction through the API.
const settings = stagingSettings(process.env);

const run = await readStagingRun(settings);

const session = await signIn(settings.origin, run.account);

const missing = missingTransactions(run.transactions, await listTransactions(session, run.groupId));

if (missing.length > 0) {
  console.error(
    JSON.stringify({ passed: false, missingClientIds: missing.map(row => row.clientId) }),
  );
  process.exitCode = 1;
} else console.log(JSON.stringify({ passed: true, transactions: run.transactions.length }));
