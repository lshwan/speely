import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { AppTestVerdict } from './xcode-test-verdict';

/** A case runs its XCUITest at most twice: once, and once more only after a stall. */
export const suiteCaseAttempts = 2;

/** At most this many cases of one run may retry a stall; a stall past it fails its case. */
export const maxStallRetriedSuiteCases = 2;

/** After one attempt: keep its result (a pass, or a failure that is not a stall), retry it, or fail a stall past a bound. */
export type StallRetryDecision =
  { type: 'keep' } | { type: 'retry'; reason: string } | { type: 'refuse'; reason: string };

export function decideStallRetry(options: {
  verdict: AppTestVerdict;
  attempt: number;
  /** Cases of this run that already retried a stall, not counting this one. */
  retriedCases: number;
}): StallRetryDecision {
  const { verdict, attempt, retriedCases } = options;
  if (verdict.type !== 'stalled') return { type: 'keep' };
  if (attempt >= suiteCaseAttempts)
    return {
      type: 'refuse',
      reason: `stalled on attempt ${String(attempt)} of ${String(suiteCaseAttempts)}: a case retries a stall at most once`,
    };
  if (retriedCases >= maxStallRetriedSuiteCases)
    return {
      type: 'refuse',
      reason: `stalled, not retried: ${String(retriedCases)} cases of this run already retried a stall (at most ${String(maxStallRetriedSuiteCases)})`,
    };
  return { type: 'retry', reason: verdict.reason };
}

/** One line for the end of the run, naming every case that needed a stall retry. */
export function describeSuiteStallRetries(options: {
  retried: readonly string[];
  ranCount: number;
}): string {
  const counted = `${String(options.retried.length)} of ${String(options.ranCount)} iOS suite cases retried a stall (at most ${String(maxStallRetriedSuiteCases)} allowed)`;
  return options.retried.length === 0 ? counted : `${counted}: ${options.retried.join(', ')}`;
}

/** An attempt that stalled and was retried, with where its logs, xcresult and server records were kept. */
export type StalledAttempt = { attempt: number; reason: string; evidenceDirectory: string };

/** What one attempt of a case left: its own checks, and the verdict on its XCUITest when it ran. */
export type SuiteCaseAttempt<Result> = { result: Result; verdict: AppTestVerdict | undefined };

type CheckedResult = { passed: boolean; failures: readonly string[] };

export type RetriedResult<Result> = Result & { stalledAttempts: readonly StalledAttempt[] };

/** The report fields that name files in the case directory, which the retry fills again. */
const reportPathFields = ['resultPath', 'dbPath', 'serverLogPath'] as const;

const reportSchema = z.record(z.string(), z.unknown());

async function relocateReportPaths(options: {
  evidenceDirectory: string;
  caseDirectory: string;
}): Promise<void> {
  const reportPath = join(options.evidenceDirectory, 'report.json');
  let text: string;
  try {
    text = await readFile(reportPath, 'utf8');
  } catch (error) {
    // An attempt whose XCUITest left no readable result writes no report.
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
    throw error;
  }
  const report = reportSchema.parse(JSON.parse(text));
  const relocated = Object.fromEntries(
    reportPathFields.flatMap(field => {
      const path = report[field];
      return typeof path === 'string' && path.startsWith(`${options.caseDirectory}/`)
        ? [[field, options.evidenceDirectory + path.slice(options.caseDirectory.length)]]
        : [];
    }),
  );
  await writeFile(reportPath, JSON.stringify({ ...report, ...relocated }, null, 2) + '\n');
}

/**
 * Moves a stalled attempt's log, xcresult and server records to <case>.stalled-attempt-N, so the retry
 * cannot overwrite them, and points its report at the moved files.
 */
export async function keepStalledAttempt(caseDirectory: string, attempt: number): Promise<string> {
  const evidenceDirectory = `${caseDirectory}.stalled-attempt-${String(attempt)}`;
  await rename(caseDirectory, evidenceDirectory);
  await relocateReportPaths({ evidenceDirectory, caseDirectory });
  return evidenceDirectory;
}

function failureText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Runs a case, and again after a stall, within suiteCaseAttempts and maxStallRetriedSuiteCases. */
export async function runWithStallRetry<Result extends CheckedResult>(options: {
  runAttempt: () => Promise<SuiteCaseAttempt<Result>>;
  keepStalledAttempt: (attempt: number) => Promise<string>;
  restartSimulator: () => Promise<void>;
  isInterrupted: () => boolean;
  /** Cases of this run that already retried a stall. */
  retriedCases: number;
}): Promise<RetriedResult<Result>> {
  const stalledAttempts: StalledAttempt[] = [];
  for (let attempt = 1; ; attempt++) {
    const { result, verdict } = await options.runAttempt();
    const decision: StallRetryDecision =
      verdict === undefined || options.isInterrupted()
        ? { type: 'keep' }
        : decideStallRetry({ verdict, attempt, retriedCases: options.retriedCases });
    switch (decision.type) {
      case 'keep':
        return { ...result, stalledAttempts };
      case 'refuse':
        return {
          ...result,
          passed: false,
          failures: [...result.failures, decision.reason],
          stalledAttempts,
        };
      case 'retry':
        break;
      default: {
        const unhandled: never = decision;
        throw new Error(`Unknown stall retry decision ${JSON.stringify(unhandled)}`);
      }
    }
    try {
      const evidenceDirectory = await options.keepStalledAttempt(attempt);
      stalledAttempts.push({ attempt, reason: decision.reason, evidenceDirectory });
      await options.restartSimulator();
    } catch (error) {
      const failures = [...result.failures, `stall retry not started: ${failureText(error)}`];
      return { ...result, passed: false, failures, stalledAttempts };
    }
    if (options.isInterrupted()) return { ...result, stalledAttempts };
  }
}

/** The cases of a run that needed a stall retry, for the per-run bound, the summary and the gate record. */
export function stallRetriedCases(
  results: readonly { name: string; stalledAttempts: readonly StalledAttempt[] }[],
): string[] {
  return results.filter(result => result.stalledAttempts.length > 0).map(result => result.name);
}
