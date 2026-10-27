import { stripVTControlCharacters } from 'node:util';
import {
  productionRequestError,
  serverErrorAnswerPattern,
} from '../../../tests/acceptance/helpers/browser-guards';
import type { ReportedCase } from './acceptance-report';

// The upgrade rehearsal's seed run when the previous release predates the rehearsal's case list, so the candidate's
// specs drive its apps (infra/scripts/staging/upgrade.sh, step_previous). A case may then fail on a screen the
// candidate changed. Such a failure is reported, not blocking: what an upgrade can break is checked after the
// switch (verify-upgrade-seed.ts) and by the logs step (5xx, ERROR, log.rejected over the whole run).

/** A seed case that failed against the previous release's screens, and the first line of why. */
export type SeedCaseMismatch = { caseId: string; status: string; firstError: string };

export type PreviousSeedVerdict =
  | { type: 'passed' }
  | { type: 'screens-differ'; mismatches: SeedCaseMismatch[] }
  | { type: 'blocked'; reasons: string[] };

const caseIdPattern = /^\[([A-Z]\d+)\]/;

// A case that stopped on a step's own timeout or an assertion: either may be a screen the specs do not know.
const screenFailureStatuses: ReadonlySet<string> = new Set(['failed', 'timedOut']);

const errorLineLimit = 200;

function caseIdOf(title: string): string | undefined {
  return caseIdPattern.exec(title)?.[1];
}

function firstErrorLine(errors: ReadonlyArray<string>): string {
  const line = stripVTControlCharacters(errors.at(0) ?? '')
    .split('\n')[0]
    .trim();
  return line.slice(0, errorLineLimit) || 'no error message';
}

/** An app error that is no screen's doing: the target answered 5xx, or the app reached for production. */
function upgradeEvidence(errors: ReadonlyArray<string>): string | undefined {
  const text = errors.join('\n');
  if (text.includes(productionRequestError)) return 'a request to production';
  if (serverErrorAnswerPattern.test(text)) return 'a 5xx answer from staging';
  return undefined;
}

/** The last attempt of each case, by id. */
function lastResults(cases: ReadonlyArray<ReportedCase>): Map<string, ReportedCase> {
  const byCase = new Map<string, ReportedCase>();
  for (const entry of cases) {
    const caseId = caseIdOf(entry.title);
    if (caseId === undefined) continue;
    const kept = byCase.get(caseId);
    if (kept === undefined || entry.retry >= kept.retry) byCase.set(caseId, entry);
  }
  return byCase;
}

type CaseJudgement =
  | { type: 'passed' }
  | { type: 'blocking'; reason: string }
  | { type: 'screen-mismatch'; mismatch: SeedCaseMismatch };

function judgeCase(caseId: string, entry: ReportedCase | undefined): CaseJudgement {
  if (entry === undefined)
    return { type: 'blocking', reason: `[${caseId}] left no result: it never ran` };
  if (entry.status === 'passed') return { type: 'passed' };
  if (!screenFailureStatuses.has(entry.status))
    return { type: 'blocking', reason: `[${caseId}] did not finish (${entry.status})` };
  const evidence = upgradeEvidence(entry.errors);
  if (evidence !== undefined)
    return { type: 'blocking', reason: `[${caseId}] failed on ${evidence}` };
  return {
    type: 'screen-mismatch',
    mismatch: { caseId, status: entry.status, firstError: firstErrorLine(entry.errors) },
  };
}

/**
 * Judges one seed suite run by the candidate's specs against an older release: every listed case must have run; a
 * case may fail only as a screen would make it fail; and a suite that failed with every case passed failed outside
 * its cases.
 */
export function previousSeedVerdict(options: {
  listedCaseIds: ReadonlyArray<string>;
  cases: ReadonlyArray<ReportedCase>;
  suiteExitStatus: number;
}): PreviousSeedVerdict {
  const results = lastResults(options.cases);
  const judged = options.listedCaseIds.map(caseId => judgeCase(caseId, results.get(caseId)));
  const reasons = judged.flatMap(judgement =>
    judgement.type === 'blocking' ? [judgement.reason] : [],
  );
  const mismatches = judged.flatMap(judgement =>
    judgement.type === 'screen-mismatch' ? [judgement.mismatch] : [],
  );
  if (reasons.length > 0) return { type: 'blocked', reasons };
  if (mismatches.length > 0) return { type: 'screens-differ', mismatches };
  if (options.suiteExitStatus !== 0)
    return {
      type: 'blocked',
      reasons: [
        `the suite exited ${String(options.suiteExitStatus)} though every listed case passed`,
      ],
    };
  return { type: 'passed' };
}
