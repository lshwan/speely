import { categorizeMerchants, signIn } from './staging-api';
import { readStagingRun, stagingSettings } from './staging-run';

// Asks the real Jev to categorize the seeded merchants again, so the logs step has entries to flush.
const settings = stagingSettings(process.env);

const run = await readStagingRun(settings);

const session = await signIn(settings.origin, run.account);

await categorizeMerchants(
  session,
  run.transactions.map(transaction => transaction.merchant),
);

console.log(JSON.stringify({ categorized: run.transactions.length }));
