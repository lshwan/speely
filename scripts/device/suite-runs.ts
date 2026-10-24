import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';

const exec = promisify(execFile);

/** The local suites the staging run requires on the candidate's commit (docs/process/environments.md). */
export const gatedSuites = ['android-device', 'ios-simulator'] as const;

export type GatedSuite = (typeof gatedSuites)[number];

/** The command that runs each suite in full, the only kind of run that leaves a record. */
export const gatedSuiteCommands: Readonly<Record<GatedSuite, string>> = Object.freeze({
  'android-device': 'npm run test:device',
  'ios-simulator': 'npx tsx scripts/device/ios/ios-suite.ts',
});

export const suiteRunSchema = z.strictObject({
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  suite: z.enum(gatedSuites),
  outcome: z.enum(['passed', 'failed']),
  finishedAt: z.iso.datetime(),
});

export type SuiteRun = z.infer<typeof suiteRunSchema>;

/** Rewritten locally by the agent harness (hook order, the trail index); nothing a suite builds or runs from. */
const harnessPathPrefixes = ['.claude/', '.trail/'] as const;

/** Under the git common directory, so every worktree of the clone reads and writes the same records. */
const suiteRunsDirectoryName = 'speely-suite-runs';

export type SuiteCheckout =
  | { type: 'clean'; commit: string }
  | { type: 'modified'; commit: string; paths: ReadonlyArray<string> };

export type SuiteRunRecording =
  { type: 'recorded'; run: SuiteRun; path: string } | { type: 'not-recorded'; reason: string };

async function git(repositoryDirectory: string, args: readonly string[]): Promise<string> {
  const { stdout } = await exec('git', ['-C', repositoryDirectory, ...args], { encoding: 'utf8' });
  return stdout;
}

/** The commit checked out, and whether the tree a suite runs from is exactly that commit. */
export async function readSuiteCheckout(repositoryDirectory: string): Promise<SuiteCheckout> {
  const commit = (await git(repositoryDirectory, ['rev-parse', 'HEAD'])).trim();
  const status = await git(repositoryDirectory, [
    'status',
    '--porcelain=v1',
    '--untracked-files=all',
  ]);
  const paths = status
    .split('\n')
    .filter(line => line !== '')
    .map(line => line.slice(3))
    .filter(path => !harnessPathPrefixes.some(prefix => path.startsWith(prefix)));
  return paths.length === 0 ? { type: 'clean', commit } : { type: 'modified', commit, paths };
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
  finishedAt: Date;
}): Promise<SuiteRunRecording> {
  const { repositoryDirectory, suite, startedOn, outcome, finishedAt } = options;
  if (startedOn.type === 'modified')
    return {
      type: 'not-recorded',
      reason: `the run started on changes not in ${startedOn.commit}: ${startedOn.paths.join(', ')}`,
    };
  const finishedOn = await readSuiteCheckout(repositoryDirectory);
  if (finishedOn.type === 'modified' || finishedOn.commit !== startedOn.commit)
    return {
      type: 'not-recorded',
      reason: `the checkout changed during the run, from ${startedOn.commit}`,
    };
  const run: SuiteRun = {
    commit: startedOn.commit,
    suite,
    outcome,
    finishedAt: finishedAt.toISOString(),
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

export function describeSuiteRunRecording(recording: SuiteRunRecording): string {
  switch (recording.type) {
    case 'recorded':
      return `recorded: ${recording.run.suite} ${recording.run.outcome} on ${recording.run.commit} (${recording.path})`;
    case 'not-recorded':
      return `no suite run recorded for the staging gate: ${recording.reason}`;
    default: {
      const unhandled: never = recording;
      throw new Error(`unhandled suite run recording ${JSON.stringify(unhandled)}`);
    }
  }
}
