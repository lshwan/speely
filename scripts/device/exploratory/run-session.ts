// One blind exploratory session on the attached phone (docs/process/exploratory-sessions.md):
//   npx tsx scripts/device/exploratory/run-session.ts --model <id> [--budget-minutes 30] [--max-turns 200]
//   npx tsx scripts/device/exploratory/run-session.ts --dry-run
// The phone comes from SPEELY_PHYSICAL_SERIAL (or the one attached); evidence lands in reports/exploratory/<session>/.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runExploratorySession, sessionExitCode, type SessionMode } from './exploratory-session';
import { sessionServerPort } from './session-server';
import { requireJevKey } from '../../operations/jev-key';

const defaultBudgetMinutes = 30;

const defaultMaxTurns = 200;

const maximumBudgetMinutes = 240;

const maximumTurns = 2000;

const { values: options } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    model: { type: 'string' },
    'budget-minutes': { type: 'string', default: String(defaultBudgetMinutes) },
    'max-turns': { type: 'string', default: String(defaultMaxTurns) },
  },
});

const budgetMinutes = Number(options['budget-minutes']);
if (!Number.isInteger(budgetMinutes) || budgetMinutes < 1 || budgetMinutes > maximumBudgetMinutes)
  throw new Error(`--budget-minutes must be a whole number of minutes, 1..${maximumBudgetMinutes}`);

const maxTurns = Number(options['max-turns']);
if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > maximumTurns)
  throw new Error(`--max-turns must be a whole number, 1..${maximumTurns}`);

if (!options['dry-run'] && !options.model) throw new Error('Pass --model <id> (or --dry-run)');

const jevKey = requireJevKey(process.env, 'The exploratory session');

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

const result = await runExploratorySession({
  repoRoot: resolve(import.meta.dirname, '../../..'),
  mode,
  budgetMinutes,
  maxTurns,
  serverPort: sessionServerPort,
  signal: interrupted.signal,
  hostEnvironment: process.env,
  jevKey,
});

process.stderr.write(
  `${result.passed ? 'Session finished' : 'Session failed'}; summary in ${result.summaryPath}\n`,
);

process.exitCode = sessionExitCode(result);
