import { z } from 'zod';
import {
  gatedSuiteCommands,
  gatedSuites,
  type GatedSuite,
  type SuiteRun,
} from '../../device/suite-runs';

/** The CI workflow the gate reads, as GitHub names it by file. */
export const checkWorkflowFile = 'check.yml';

const suiteTitles: Readonly<Record<GatedSuite, string>> = Object.freeze({
  'android-device': 'the Android device suite',
  'ios-simulator': 'the iOS simulator suite',
});

export const workflowRunsSchema = z.object({
  workflow_runs: z.array(
    z.object({
      id: z.number().int(),
      status: z.string(),
      conclusion: z.string().nullable(),
      created_at: z.iso.datetime(),
    }),
  ),
});

export const workflowJobsSchema = z.object({
  jobs: z.array(z.object({ name: z.string(), conclusion: z.string().nullable() })),
});

export type CheckWorkflowRun = {
  id: number;
  status: string;
  conclusion: string | null;
  jobs: ReadonlyArray<{ name: string; conclusion: string | null }>;
};

export type SameCommitEvidence = {
  commit: string;
  /** The latest push run of the check workflow on the commit: a pull request's run tests a merge, not the commit. */
  checkRun: CheckWorkflowRun | undefined;
  suiteRuns: Readonly<Record<GatedSuite, SuiteRun | undefined>>;
};

function checkRunGap(commit: string, run: CheckWorkflowRun | undefined): string | undefined {
  if (run === undefined)
    return `CI: the check workflow never ran on ${commit} as a push to dev or main; build the candidate from a commit on dev, where every push runs it (gh run list --workflow ${checkWorkflowFile} --commit ${commit})`;
  if (run.status !== 'completed')
    return `CI: the check workflow's run ${String(run.id)} on ${commit} has not finished: gh run watch ${String(run.id)}`;
  const unpassed = run.jobs.filter(job => job.conclusion !== 'success');
  if (run.conclusion === 'success' && run.jobs.length > 0 && unpassed.length === 0)
    return undefined;
  const jobs = unpassed.map(job => `${job.name}: ${job.conclusion ?? 'none'}`).join(', ');
  return `CI: the check workflow's run ${String(run.id)} on ${commit} did not pass (${jobs || `run ${run.conclusion ?? 'none'}, no job passed`}): gh run view ${String(run.id)} --log-failed, then a new candidate for a code fix, or gh run rerun ${String(run.id)} --failed for a failure outside the code`;
}

function suiteRunGap(
  commit: string,
  suite: GatedSuite,
  run: SuiteRun | undefined,
): string | undefined {
  const rerun = `in a clean checkout of ${commit}, run ${gatedSuiteCommands[suite]}`;
  if (run === undefined)
    return `${suiteTitles[suite]} has no full run recorded on ${commit}: ${rerun}`;
  if (run.outcome === 'passed') return undefined;
  return `${suiteTitles[suite]}'s last full run on ${commit} failed (${run.finishedAt}); a code fix needs a new candidate, and a failure outside the code a new full run: ${rerun}`;
}

/** What is missing for the staging run to start on the commit; empty when CI and both suites passed on it. */
export function sameCommitGaps(evidence: SameCommitEvidence): string[] {
  return [
    checkRunGap(evidence.commit, evidence.checkRun),
    ...gatedSuites.map(suite => suiteRunGap(evidence.commit, suite, evidence.suiteRuns[suite])),
  ].filter(gap => gap !== undefined);
}
