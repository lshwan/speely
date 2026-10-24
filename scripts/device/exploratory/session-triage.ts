import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { Finding } from './session-report';

/**
 * How triage is recorded: `triage.json` beside the session's evidence, one entry per agent finding, written
 * `untriaged`. Whoever triages sets each verdict and says why in `note` (the reproducing test, what was tried).
 */
export const triageFile = 'triage.json';

/** Where the latest staging run's blind session is named, so the run and `check-triage.ts` can find its report. */
export const stagingBlindSessionPointer = 'reports/staging-blind-session.json';

const triageVerdicts = [
  'untriaged',
  'confirmed-defect',
  'not-a-defect',
  'cannot-reproduce',
] as const;

const triageSchema = z
  .object({
    sessionId: z.string(),
    findings: z.array(
      z
        .object({
          title: z.string(),
          severity: z.string().optional(),
          verdict: z.enum(triageVerdicts),
          note: z.string(),
        })
        .strict(),
    ),
  })
  .strict();

export type Triage = z.infer<typeof triageSchema>;

export const stagingBlindSessionSchema = z.object({ reportDirectory: z.string() }).strict();

/** The triage record a session starts with: every finding untriaged. */
export function untriagedRecord(sessionId: string, findings: ReadonlyArray<Finding>): Triage {
  return {
    sessionId,
    findings: findings.map(finding => ({
      title: finding.title,
      severity: finding.severity,
      verdict: 'untriaged',
      note: '',
    })),
  };
}

/**
 * Whether the findings let the release through: the triage lists exactly the session's findings, every one
 * triaged, none a confirmed defect. A dismissal without a note says nothing about why, so it still counts as
 * untriaged; a finding dropped from the record, or one it names that the session never reported, blocks too.
 */
export type TriageStatus =
  | { type: 'clear' }
  | {
      type: 'blocked';
      untriaged: ReadonlyArray<string>;
      confirmed: ReadonlyArray<string>;
      missing: ReadonlyArray<string>;
      unexpected: ReadonlyArray<string>;
    };

/** The titles in `wanted` that `available` does not cover, counting repeats. */
function titlesNotIn(wanted: ReadonlyArray<string>, available: ReadonlyArray<string>): string[] {
  const remaining = [...available];
  return wanted.filter(title => {
    const index = remaining.indexOf(title);
    if (index === -1) return true;
    remaining.splice(index, 1);
    return false;
  });
}

export function triageStatus(triage: Triage, findingTitles: ReadonlyArray<string>): TriageStatus {
  const triagedTitles = triage.findings.map(finding => finding.title);
  const missing = titlesNotIn(findingTitles, triagedTitles);
  const unexpected = titlesNotIn(triagedTitles, findingTitles);
  const untriaged = triage.findings
    .filter(finding => finding.verdict === 'untriaged' || finding.note.trim() === '')
    .map(finding => finding.title);
  const confirmed = triage.findings
    .filter(finding => finding.verdict === 'confirmed-defect')
    .map(finding => finding.title);
  return [untriaged, confirmed, missing, unexpected].every(titles => titles.length === 0)
    ? { type: 'clear' }
    : { type: 'blocked', untriaged, confirmed, missing, unexpected };
}

export async function writeTriage(reportDirectory: string, triage: Triage): Promise<void> {
  await writeFile(join(reportDirectory, triageFile), `${JSON.stringify(triage, null, 2)}\n`);
}

export async function readTriage(reportDirectory: string): Promise<Triage> {
  const path = join(reportDirectory, triageFile);
  try {
    return triageSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (error) {
    throw new Error(`${path} is not a triage record this harness can read`, { cause: error });
  }
}
