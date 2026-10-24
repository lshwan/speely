import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { gatedSuites, readSuiteRun, suiteRunsDirectory } from '../../device/suite-runs';
import {
  checkWorkflowFile,
  sameCommitGaps,
  workflowJobsSchema,
  workflowRunsSchema,
  type CheckWorkflowRun,
} from './same-commit-gate';

// Exits 1, naming each gap, unless CI and both local device suites passed on the commit (the full 40-hex sha)
// the release candidate was built from. Reads GitHub through gh and the suite records in this clone; writes nothing.

const exec = promisify(execFile);

async function githubApi(path: string): Promise<unknown> {
  const { stdout } = await exec('gh', ['api', path], { encoding: 'utf8' });
  return JSON.parse(stdout);
}

async function latestCheckPushRun(commit: string): Promise<CheckWorkflowRun | undefined> {
  const { workflow_runs: runs } = workflowRunsSchema.parse(
    await githubApi(
      `repos/{owner}/{repo}/actions/workflows/${checkWorkflowFile}/runs?head_sha=${commit}&event=push&per_page=100`,
    ),
  );
  const latest = runs
    .toSorted((left, right) => right.created_at.localeCompare(left.created_at))
    .at(0);
  if (latest === undefined) return undefined;
  const { jobs } = workflowJobsSchema.parse(
    await githubApi(`repos/{owner}/{repo}/actions/runs/${String(latest.id)}/jobs?per_page=100`),
  );
  return { id: latest.id, status: latest.status, conclusion: latest.conclusion, jobs };
}

const commit = process.argv[2] ?? '';

if (!/^[0-9a-f]{40}$/.test(commit))
  throw new Error(`usage: check-same-commit-gate.ts <40-hex commit>, got: ${commit || 'nothing'}`);

const recordsDirectory = await suiteRunsDirectory(process.cwd());

const [checkRun, androidRun, iosRun] = await Promise.all([
  latestCheckPushRun(commit),
  readSuiteRun(recordsDirectory, commit, 'android-device'),
  readSuiteRun(recordsDirectory, commit, 'ios-simulator'),
]);

const gaps = sameCommitGaps({
  commit,
  checkRun,
  suiteRuns: { 'android-device': androidRun, 'ios-simulator': iosRun },
});

if (gaps.length > 0) {
  process.stderr.write(
    `the same-commit gate: ${String(gaps.length)} of ${String(gatedSuites.length + 1)} required passes are missing on ${commit}\n`,
  );
  for (const gap of gaps) process.stderr.write(`  - ${gap}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`the same-commit gate: CI and both device suites passed on ${commit}\n`);
}
