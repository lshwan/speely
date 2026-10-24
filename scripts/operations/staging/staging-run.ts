import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

/** Where a staging run's scripts point, from the environment infra/scripts/staging.sh exports. */
export type StagingSettings = {
  readonly origin: string;
  readonly project: string;
  readonly runDirectory: string;
};

const stagingRunFile = 'ledger.json';

// The one project a run writes to or reads data from. Of production it reads only the load balancer's requests naming
// the test phone, counted and never copied (acceptance-test-logs.ts); never its backups, secrets or other logs.
const stagingProject = 'speely-staging';

const seededTransactionSchema = z
  .object({ clientId: z.uuid(), merchant: z.string(), amountWon: z.number().int() })
  .strict();

/** The synthetic account a run seeded and the transactions its ledger must hold from then on. */
const stagingRunSchema = z
  .object({
    account: z.object({ name: z.string(), email: z.email(), password: z.string() }).strict(),
    userId: z.string(),
    groupId: z.string(),
    transactions: z.array(seededTransactionSchema).min(1),
  })
  .strict();

export type StagingRun = z.infer<typeof stagingRunSchema>;

export type SeededTransaction = z.infer<typeof seededTransactionSchema>;

/** Refuses any origin but a bare HTTPS staging host and any project but speely-staging, so a run never touches production. */
export function stagingSettings(environment: NodeJS.ProcessEnv): StagingSettings {
  const { SPEELY_STAGING_ORIGIN, SPEELY_STAGING_PROJECT, SPEELY_STAGING_RUN_DIRECTORY } =
    environment;
  if (!SPEELY_STAGING_ORIGIN || !SPEELY_STAGING_PROJECT || !SPEELY_STAGING_RUN_DIRECTORY)
    throw new Error(
      'Run this through infra/scripts/staging.sh, which sets SPEELY_STAGING_ORIGIN, SPEELY_STAGING_PROJECT and SPEELY_STAGING_RUN_DIRECTORY.',
    );

  const origin = new URL(SPEELY_STAGING_ORIGIN);
  if (
    origin.protocol !== 'https:' ||
    !origin.hostname.startsWith('staging.') ||
    origin.href !== `${origin.origin}/`
  )
    throw new Error(`${SPEELY_STAGING_ORIGIN} is not a bare https://staging.… origin.`);
  if (SPEELY_STAGING_PROJECT !== stagingProject)
    throw new Error(`${SPEELY_STAGING_PROJECT} is not ${stagingProject}.`);

  return {
    origin: origin.origin,
    project: SPEELY_STAGING_PROJECT,
    runDirectory: SPEELY_STAGING_RUN_DIRECTORY,
  };
}

export async function readStagingRun(settings: StagingSettings): Promise<StagingRun> {
  const path = join(settings.runDirectory, stagingRunFile);
  try {
    return stagingRunSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (error) {
    throw new Error(`No seeded ledger at ${path}: run infra/scripts/staging.sh seed first.`, {
      cause: error,
    });
  }
}

/** The run directory is git-ignored and holds synthetic data only. */
export async function writeStagingRun(settings: StagingSettings, run: StagingRun): Promise<void> {
  await mkdir(settings.runDirectory, { recursive: true, mode: 0o700 });
  await writeFile(join(settings.runDirectory, stagingRunFile), JSON.stringify(run, null, 2), {
    mode: 0o600,
  });
}

/** Seeded transactions missing from a ledger, by client id, merchant and amount; empty when all are there. */
export function missingTransactions(
  expected: readonly SeededTransaction[],
  actual: readonly SeededTransaction[],
): SeededTransaction[] {
  const present = new Set(
    actual.map(row => `${row.clientId}|${row.merchant}|${String(row.amountWon)}`),
  );
  return expected.filter(
    row => !present.has(`${row.clientId}|${row.merchant}|${String(row.amountWon)}`),
  );
}
