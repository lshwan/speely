import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { inDrillWorkspace } from './drill-workspace';
import { interruptDecision, newestListedBackup } from './drill-judgement';
import {
  downloadBackup,
  listBackupObjectNames,
  readBackupKey,
  type ProductionTarget,
} from './production-backups';
import { verifyRestoredBackup, type RestoreDrillReport } from './verify-restore';

const usage =
  'Usage: npx tsx scripts/operations/restore-drill/restore-drill.ts --project PROJECT_ID --bucket BACKUP_BUCKET';

type DrillOutcome =
  | { readonly type: 'verified'; readonly report: RestoreDrillReport }
  | { readonly type: 'failed'; readonly error: string };

function parseTargetOrExit(argumentsAfterScript: readonly string[]): ProductionTarget {
  try {
    const { values } = parseArgs({
      args: [...argumentsAfterScript],
      options: { project: { type: 'string' }, bucket: { type: 'string' } },
      strict: true,
    });
    if (values.project && values.bucket) return { project: values.project, bucket: values.bucket };
  } catch {
    // parseArgs rejects unknown or malformed options; the usage line below says what it takes.
  }

  console.error(usage);
  return process.exit(1);
}

async function drillNewestBackup(
  target: ProductionTarget,
  directory: string,
  signal: AbortSignal,
): Promise<RestoreDrillReport> {
  const newest = newestListedBackup(await listBackupObjectNames(target, signal));
  if (!newest) throw new Error(`gs://${target.bucket} holds no managed backup.`);

  const downloads = join(directory, 'download');
  await mkdir(downloads, { mode: 0o700 });
  const backup = await downloadBackup({
    target,
    name: newest.name,
    directory: downloads,
    signal,
  });
  const key = await readBackupKey(target, process.env.SPEELY_BACKUP_KEY, signal);

  try {
    return await verifyRestoredBackup({ ...backup, key, directory, now: Date.now(), signal });
  } finally {
    key.fill(0);
  }
}

const target = parseTargetOrExit(process.argv.slice(2));

/**
 * Node emits no 'exit' on an unhandled signal, so every terminating signal is handled here: the
 * first aborts the drill (the workspace is erased and reported), a later one exits at once and
 * the workspace's exit hook still erases it.
 */
function abortOnInterrupt(): AbortSignal {
  const controller = new AbortController();
  const interruption: { firstAtMs?: number } = {};

  for (const signalName of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    process.on(signalName, () => {
      const decision = interruptDecision(interruption.firstAtMs, Date.now());
      switch (decision) {
        case 'exit':
          return process.exit(130);
        case 'ignore':
          return;
        case 'abort':
          interruption.firstAtMs = Date.now();
          controller.abort(new Error(`Interrupted by ${signalName}; erasing the restored copy.`));
          return;
        default: {
          const unhandled: never = decision;
          throw new Error(`Unhandled interrupt decision ${String(unhandled)}`);
        }
      }
    });

  return controller.signal;
}

const interruptSignal = abortOnInterrupt();

const { outcome, erased } = await inDrillWorkspace(async (directory): Promise<DrillOutcome> => {
  try {
    return {
      type: 'verified',
      report: await drillNewestBackup(target, directory, interruptSignal),
    };
  } catch (error) {
    return {
      type: 'failed',
      error: error instanceof Error ? error.message : 'The restore drill failed.',
    };
  }
});

switch (outcome.type) {
  case 'verified':
    console.log(JSON.stringify({ ...outcome.report, workspaceErased: erased }, null, 2));
    break;
  case 'failed':
    console.error(JSON.stringify({ passed: false, error: outcome.error, workspaceErased: erased }));
    break;
  default: {
    const unhandled: never = outcome;
    throw new Error(`Unhandled drill outcome ${JSON.stringify(unhandled)}`);
  }
}

process.exitCode = outcome.type === 'verified' && outcome.report.passed && erased ? 0 : 1;
