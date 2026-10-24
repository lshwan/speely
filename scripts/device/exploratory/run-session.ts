// One blind exploratory session on the attached phone (docs/process/exploratory-sessions.md):
//   npx tsx scripts/device/exploratory/run-session.ts --model <id> [--budget-minutes 30] [--max-turns 200] [--max-budget-usd 20]
//   npx tsx scripts/device/exploratory/run-session.ts --dry-run
// --target staging drives the phone against staging instead of a temporary server; infra/scripts/staging.sh runs it
// that way after the acceptance cases. The phone comes from SPEELY_PHYSICAL_SERIAL (or the one attached); evidence
// lands in reports/exploratory/<session>/.
import { writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { resendReadKeyVariable } from '../../operations/staging/resend-mail';
import { stagingSettings } from '../../operations/staging/staging-run';
import { runExploratorySession, sessionExitCode, type SessionMode } from './exploratory-session';
import { sessionServerPort } from './session-server';
import type { SessionTarget } from './session-targets';
import { stagingBlindSessionPointer, triageFile } from './session-triage';
import { requireJevKey } from '../../operations/jev-key';

const defaultBudgetMinutes = 30;

const defaultMaxTurns = 200;

const defaultMaxBudgetUsd = 20;

const maximumBudgetMinutes = 240;

const maximumTurns = 2000;

const maximumBudgetUsd = 200;

const { values: options } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    target: { type: 'string', default: 'local' },
    model: { type: 'string' },
    'budget-minutes': { type: 'string', default: String(defaultBudgetMinutes) },
    'max-turns': { type: 'string', default: String(defaultMaxTurns) },
    'max-budget-usd': { type: 'string', default: String(defaultMaxBudgetUsd) },
  },
});

const budgetMinutes = Number(options['budget-minutes']);
if (!Number.isInteger(budgetMinutes) || budgetMinutes < 1 || budgetMinutes > maximumBudgetMinutes)
  throw new Error(`--budget-minutes must be a whole number of minutes, 1..${maximumBudgetMinutes}`);

const maxTurns = Number(options['max-turns']);
if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > maximumTurns)
  throw new Error(`--max-turns must be a whole number, 1..${maximumTurns}`);

const maxBudgetUsd = Number(options['max-budget-usd']);
if (!Number.isFinite(maxBudgetUsd) || maxBudgetUsd <= 0 || maxBudgetUsd > maximumBudgetUsd)
  throw new Error(`--max-budget-usd must be a dollar amount above 0, at most ${maximumBudgetUsd}`);

if (!options['dry-run'] && !options.model) throw new Error('Pass --model <id> (or --dry-run)');

function sessionTarget(name: string | undefined): SessionTarget {
  switch (name) {
    case 'local':
      return {
        type: 'local',
        serverPort: sessionServerPort,
        jevKey: requireJevKey(process.env, 'The exploratory session'),
      };
    case 'staging': {
      const settings = stagingSettings(process.env);
      const resendKey = process.env[resendReadKeyVariable];
      if (!resendKey)
        throw new Error(
          `A staging session registers its accounts through staging's mail: set ${resendReadKeyVariable} to the full-access staging Resend key`,
        );
      return { type: 'staging', origin: settings.origin, project: settings.project, resendKey };
    }
    case undefined:
    default:
      throw new Error(`--target must be local or staging, not ${name ?? 'nothing'}`);
  }
}

const target = sessionTarget(options.target);

const mode: SessionMode = options['dry-run']
  ? { type: 'dry-run' }
  : {
      type: 'phone',
      adbPath: process.env.SPEELY_ADB ?? 'adb',
      requestedSerial: process.env.SPEELY_PHYSICAL_SERIAL || undefined,
      model: options.model ?? '',
    };

const interrupted = new AbortController();

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => interrupted.abort());

const repoRoot = resolve(import.meta.dirname, '../../..');

const result = await runExploratorySession({
  repoRoot,
  mode,
  target,
  budgetMinutes,
  maxTurns,
  maxBudgetUsd,
  signal: interrupted.signal,
  hostEnvironment: process.env,
});

const cost =
  result.agentCostUsd === undefined
    ? `not reported (the agent was stopped before it reported); at most $${maxBudgetUsd.toFixed(2)}, the --max-budget-usd cap`
    : `$${result.agentCostUsd.toFixed(2)}`;

process.stderr.write(
  [
    `${result.passed ? 'Session finished' : 'Session failed'}; summary in ${result.summaryPath}`,
    `Agent cost: ${cost}`,
    `Oracle hits: ${result.oracleHitCount}; agent findings: ${result.findingCount}`,
    '',
  ].join('\n'),
);

if (target.type === 'staging') {
  // The run names this session's report here; check-triage.ts reads it to say whether the release may be promoted.
  await writeFile(
    join(repoRoot, stagingBlindSessionPointer),
    `${JSON.stringify({ reportDirectory: relative(repoRoot, result.reportDirectory) }, null, 2)}\n`,
  );
  if (result.findingCount > 0)
    process.stderr.write(
      `The release is NOT promotable until each of the ${result.findingCount} findings is triaged in ${join(relative(repoRoot, result.reportDirectory), triageFile)}; check with: npx tsx scripts/device/exploratory/check-triage.ts\n`,
    );
}

process.exitCode = sessionExitCode(result);
