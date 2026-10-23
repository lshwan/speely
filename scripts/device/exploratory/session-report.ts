import type { OracleHit } from './log-oracles';
import type { ActionLogEntry } from './phone-daemon';

/** One section of the agent's FINDINGS.md, in the format BRIEF.md asks for. */
export type Finding = {
  title: string;
  severity?: string;
  steps: ReadonlyArray<string>;
  expected?: string;
  actual?: string;
  phoneSteps: ReadonlyArray<number>;
  screens: ReadonlyArray<string>;
};

/** A recording file and the wall-clock span it covers. */
export type RecordingChunk = { path: string; startMs: number; endMs: number };

const maximumStepRange = 10000;

function labelled(lines: ReadonlyArray<string>, label: string): string | undefined {
  const prefix = `${label.toLowerCase()}:`;
  const line = lines.find(candidate => candidate.trim().toLowerCase().startsWith(prefix));
  return line?.trim().slice(prefix.length).trim() || undefined;
}

/** Step numbers from text like `12-18, 25`. */
export function parseStepNumbers(text: string): number[] {
  const steps = [...text.matchAll(/(\d+)\s*(?:[-–~]\s*(\d+))?/g)].flatMap(([, first, last]) => {
    const from = Number(first);
    const to = last === undefined ? from : Number(last);
    if (to < from || to - from > maximumStepRange) return [from];
    return Array.from({ length: to - from + 1 }, (_, offset) => from + offset);
  });
  return [...new Set(steps)].toSorted((left, right) => left - right);
}

/** The findings in the agent's FINDINGS.md; text outside `## ` sections is ignored. */
export function parseFindings(markdown: string): Finding[] {
  return markdown
    .split(/^## /m)
    .slice(1)
    .map(section => {
      const [titleLine = '', ...lines] = section.split(/\r?\n/);
      const stepsStart = lines.findIndex(line => /^\s*steps:/i.test(line));
      const steps =
        stepsStart < 0
          ? []
          : lines
              .slice(stepsStart + 1)
              .map(line => /^\s*\d+[.)]\s+(.*)$/.exec(line)?.[1])
              .filter(step => step !== undefined);
      return {
        title: titleLine.trim(),
        severity: labelled(lines, 'Severity'),
        steps,
        expected: labelled(lines, 'Expected'),
        actual: labelled(lines, 'Actual'),
        phoneSteps: parseStepNumbers(labelled(lines, 'Phone steps') ?? ''),
        screens: [...section.matchAll(/screens\/\d+\.png/g)].map(([path]) => path),
      };
    })
    .filter(finding => finding.title !== '');
}

/** The last action that started at or before `timeMs`: what an oracle hit most likely followed. */
export function precedingAction(
  actions: ReadonlyArray<ActionLogEntry>,
  timeMs: number,
): ActionLogEntry | undefined {
  return actions.filter(action => action.startMs <= timeMs).at(-1);
}

/** The recordings that overlap a span of time. */
export function recordingsCovering(
  chunks: ReadonlyArray<RecordingChunk>,
  { fromMs, toMs }: { fromMs: number; toMs: number },
): string[] {
  return chunks
    .filter(chunk => chunk.startMs <= toMs && chunk.endMs >= fromMs)
    .map(chunk => chunk.path);
}

export type SessionSummaryInput = {
  session: Record<string, unknown>;
  findings: ReadonlyArray<Finding>;
  hits: ReadonlyArray<OracleHit>;
  actions: ReadonlyArray<ActionLogEntry>;
  recordings: ReadonlyArray<RecordingChunk>;
  /** Evidence files every entry can point to, relative to the session directory. */
  evidence: Readonly<Record<string, string>>;
};

function describeAction(action: ActionLogEntry): {
  step: number;
  atMs: number;
  command: string;
  outcome: string;
} {
  return {
    step: action.step,
    atMs: action.startMs,
    command: action.argv.join(' '),
    outcome: action.outcome,
  };
}

const hitContextMs = 15000;

/** summary.json: each finding and oracle hit, with its steps and the evidence to open first. */
export function sessionSummary(input: SessionSummaryInput): Record<string, unknown> {
  const { findings, hits, actions, recordings, evidence } = input;
  const actionByStep = new Map(actions.map(action => [action.step, action]));
  return {
    ...input.session,
    evidence,
    findings: findings.map(finding => {
      const cited = finding.phoneSteps.flatMap(step => {
        const action = actionByStep.get(step);
        return action === undefined ? [] : [action];
      });
      const span =
        cited.length === 0
          ? undefined
          : {
              fromMs: Math.min(...cited.map(action => action.startMs)),
              toMs: Math.max(...cited.map(action => action.endMs)),
            };
      return {
        ...finding,
        phoneActions: cited.map(describeAction),
        recordings: span === undefined ? [] : recordingsCovering(recordings, span),
      };
    }),
    oracleHits: hits.map(hit => {
      const preceding = precedingAction(actions, hit.timeMs);
      return {
        ...hit,
        at: new Date(hit.timeMs).toISOString(),
        precedingAction: preceding === undefined ? null : describeAction(preceding),
        recordings: recordingsCovering(recordings, {
          fromMs: hit.timeMs - hitContextMs,
          toMs: hit.timeMs,
        }),
      };
    }),
  };
}
