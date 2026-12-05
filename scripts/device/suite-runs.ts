import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { SuiteDevice } from './ios/ios-simulator';
import type { StallExperiment } from './ios/stall-experiment';

const exec = promisify(execFile);

/** The local suites the staging run requires on the candidate's commit (docs/process/environments.md). */
export const gatedSuites = ['android-device', 'ios-simulator'] as const;

export type GatedSuite = (typeof gatedSuites)[number];

/** The command that runs each suite in full, the only kind of run that leaves a record. */
export const gatedSuiteCommands: Readonly<Record<GatedSuite, string>> = Object.freeze({
  'android-device': 'npm run test:device',
  'ios-simulator': 'npx tsx scripts/device/ios/ios-suite.ts',
});

const suiteRunSchema = z.strictObject({
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  suite: z.enum(gatedSuites),
  outcome: z.enum(['passed', 'failed']),
  finishedAt: z.iso.datetime(),
  /** iOS only: the cases that passed or failed after a bounded stall retry; a pass after one still passes. */
  stallRetried: z.array(z.string()).optional(),
});

export type SuiteRun = z.infer<typeof suiteRunSchema>;

/** Rewritten locally by the agent harness (hook order, the trail index); nothing a suite builds or runs from. */
const harnessPathPrefixes = ['.claude/', '.trail/'] as const;

/** Under the git common directory, so every worktree of the clone reads and writes the same records. */
const suiteRunsDirectoryName = 'speely-suite-runs';

export type SuiteCheckout =
  | { type: 'clean'; commit: string }
  | { type: 'modified'; commit: string; paths: ReadonlyArray<string> };

/** What a finished run records: a full run's outcome, or why it records nothing. */
export type SuiteRunDecision =
  | { type: 'record'; outcome: SuiteRun['outcome']; stallRetried?: readonly string[] }
  | { type: 'skip'; reason: string };

/** Playwright's FullResult status, the device suite's overall outcome. */
export type DeviceRunStatus = 'passed' | 'failed' | 'timedout' | 'interrupted';

export type SuiteRunRecording =
  { type: 'recorded'; run: SuiteRun; path: string } | { type: 'not-recorded'; reason: string };

async function git(repositoryDirectory: string, args: readonly string[]): Promise<string> {
  const { stdout } = await exec('git', ['-C', repositoryDirectory, ...args], { encoding: 'utf8' });
  return stdout;
}

/** Each changed entry's paths from `git status --porcelain=v1 -z`: a rename or copy names its source too. */
export function statusEntryPaths(status: string): string[][] {
  const fields = status.split('\0').filter(field => field !== '');
  const entries: string[][] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    const isRenameOrCopy = /[RC]/.test(field.slice(0, 2));
    const paths = [field.slice(3)];
    if (isRenameOrCopy && i + 1 < fields.length) paths.push(fields[++i]);
    entries.push(paths);
  }
  return entries;
}

function isHarnessPath(path: string): boolean {
  return harnessPathPrefixes.some(prefix => path.startsWith(prefix));
}

/** The top level of the checkout that holds `directory`, where build evidence hashes its sources. */
export async function repositoryTopLevel(directory: string): Promise<string> {
  return (await git(directory, ['rev-parse', '--show-toplevel'])).trim();
}

/** The commit checked out, and whether the tree a suite runs from is exactly that commit. */
export async function readSuiteCheckout(repositoryDirectory: string): Promise<SuiteCheckout> {
  const commit = (await git(repositoryDirectory, ['rev-parse', 'HEAD'])).trim();
  const status = await git(repositoryDirectory, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
  ]);
  const paths = statusEntryPaths(status)
    .filter(entryPaths => !entryPaths.every(isHarnessPath))
    .flat();
  return paths.length === 0 ? { type: 'clean', commit } : { type: 'modified', commit, paths };
}

/** The Android device suite: only a plain full run counts, and a failure counts even with tests skipped after it. */
export function deviceSuiteOutcome(options: {
  narrowing: readonly string[];
  status: DeviceRunStatus;
  ranCount: number;
  skippedCount: number;
}): SuiteRunDecision {
  const { narrowing, status, ranCount, skippedCount } = options;
  if (narrowing.length > 0)
    return {
      type: 'skip',
      reason: `the run was narrowed by ${narrowing.join(' ')}; run plain npm run test:device`,
    };
  if (status === 'interrupted') return { type: 'skip', reason: 'the run was interrupted' };
  if (ranCount === 0) return { type: 'skip', reason: 'no test ran' };
  if (status !== 'passed') return { type: 'record', outcome: 'failed' };
  if (skippedCount > 0) return { type: 'skip', reason: `${String(skippedCount)} test(s) skipped` };
  return { type: 'record', outcome: 'passed' };
}

/** The iOS simulator suite: a run of every case passes only when each case ran and passed. */
export function iosSuiteOutcome(options: {
  device: SuiteDevice;
  only: string | undefined;
  experiment: StallExperiment | undefined;
  interrupted: boolean;
  ranCount: number;
  casesCount: number;
  allPassed: boolean;
  stallRetried: readonly string[];
}): SuiteRunDecision {
  const { device, only, experiment, interrupted, ranCount, casesCount, allPassed, stallRetried } =
    options;
  if (device !== 'iphone')
    return { type: 'skip', reason: `--device ${device}: the gate records the iPhone run` };
  if (only !== undefined) return { type: 'skip', reason: '--only ran a subset of the cases' };
  if (experiment !== undefined)
    return { type: 'skip', reason: `--experiment ${experiment} changed the build or simulator` };
  if (interrupted) return { type: 'skip', reason: 'the run was interrupted' };
  if (ranCount === 0) return { type: 'skip', reason: 'no case ran' };
  const passed = ranCount === casesCount && allPassed;
  return { type: 'record', outcome: passed ? 'passed' : 'failed', stallRetried };
}

export async function suiteRunsDirectory(repositoryDirectory: string): Promise<string> {
  const commonDirectory = (
    await git(repositoryDirectory, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  ).trim();
  return join(commonDirectory, suiteRunsDirectoryName);
}

function suiteRunPath(directory: string, commit: string, suite: GatedSuite): string {
  return join(directory, commit, `${suite}.json`);
}

/** The latest full run of the suite on the commit, or undefined when none was recorded. */
export async function readSuiteRun(
  directory: string,
  commit: string,
  suite: GatedSuite,
): Promise<SuiteRun | undefined> {
  const path = suiteRunPath(directory, commit, suite);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
  const run = suiteRunSchema.parse(JSON.parse(text));
  if (run.commit !== commit || run.suite !== suite)
    throw new Error(`${path} records ${run.suite} on ${run.commit}, not ${suite} on ${commit}`);
  return run;
}

/**
 * Records a full run's outcome on the commit it started on, replacing the commit's earlier record of the suite.
 * Nothing is recorded when the tree differed from the commit, or the checkout moved during the run.
 */
export async function recordSuiteRun(options: {
  repositoryDirectory: string;
  suite: GatedSuite;
  startedOn: SuiteCheckout;
  outcome: SuiteRun['outcome'];
  stallRetried?: readonly string[];
  finishedAt: Date;
}): Promise<SuiteRunRecording> {
  const { repositoryDirectory, suite, startedOn, outcome, stallRetried, finishedAt } = options;
  if (startedOn.type === 'modified')
    return {
      type: 'not-recorded',
      reason: `the run started on changes not in ${startedOn.commit}: ${startedOn.paths.join(', ')}`,
    };
  const finishedOn = await readSuiteCheckout(repositoryDirectory);
  if (finishedOn.commit !== startedOn.commit)
    return {
      type: 'not-recorded',
      reason: `the checkout moved during the run, from ${startedOn.commit} to ${finishedOn.commit}`,
    };
  if (finishedOn.type === 'modified')
    return {
      type: 'not-recorded',
      reason: `the tree changed during the run: ${finishedOn.paths.join(', ')}`,
    };
  const run: SuiteRun = {
    commit: startedOn.commit,
    suite,
    outcome,
    finishedAt: finishedAt.toISOString(),
    // Only when a case retried, so an older checkout's strict schema still reads an ordinary record.
    ...(stallRetried?.length ? { stallRetried: [...stallRetried] } : {}),
  };
  const directory = await suiteRunsDirectory(repositoryDirectory);
  const path = suiteRunPath(directory, run.commit, suite);
  await mkdir(join(directory, run.commit), { recursive: true });
  // Renamed into place, so a reader never sees a half-written record.
  const partialPath = `${path}.${String(process.pid)}.partial`;
  await writeFile(partialPath, JSON.stringify(run) + '\n');
  await rename(partialPath, path);
  return { type: 'recorded', run, path };
}

/** Records the run when the decision is to, and says why not otherwise. */
export async function recordDecidedSuiteRun(options: {
  repositoryDirectory: string;
  suite: GatedSuite;
  startedOn: SuiteCheckout;
  decision: SuiteRunDecision;
  finishedAt: Date;
}): Promise<SuiteRunRecording> {
  const { decision, ...run } = options;
  if (decision.type === 'skip') return { type: 'not-recorded', reason: decision.reason };
  return recordSuiteRun({
    ...run,
    outcome: decision.outcome,
    stallRetried: decision.stallRetried,
  });
}

export function describeSuiteRunRecording(recording: SuiteRunRecording): string {
  switch (recording.type) {
    case 'recorded': {
      const { suite, outcome, commit, stallRetried = [] } = recording.run;
      const retried = stallRetried.length
        ? `, after a stall retry of ${stallRetried.join(', ')}`
        : '';
      return `recorded: ${suite} ${outcome} on ${commit}${retried} (${recording.path})`;
    }
    case 'not-recorded':
      return `no suite run recorded for the staging gate: ${recording.reason}`;
    default: {
      const unhandled: never = recording;
      throw new Error(`unhandled suite run recording ${JSON.stringify(unhandled)}`);
    }
  }
}
