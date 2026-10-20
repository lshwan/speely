import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';

export type Violation = { file: string; rule: string; line: number; message: string };

/** Violations the code already had when a check was introduced, counted per file and rule. */
type ViolationCounts = Readonly<Record<string, Readonly<Record<string, number>>>>;

type ExcessGroup = { file: string; rule: string; allowed: number; violations: Violation[] };

type ShrunkGroup = { file: string; rule: string; allowed: number; current: number };

type BaselineComparison = { excess: ExcessGroup[]; shrunk: ShrunkGroup[] };

const violationCountsSchema = z.record(
  z.string(),
  z.record(z.string(), z.number().int().positive()),
);

function groupKey(file: string, rule: string): string {
  return JSON.stringify([file, rule]);
}

function groupViolations(violations: readonly Violation[]): Map<string, Violation[]> {
  const groups = new Map<string, Violation[]>();
  for (const violation of violations) {
    const key = groupKey(violation.file, violation.rule);
    groups.set(key, [...(groups.get(key) ?? []), violation]);
  }
  return groups;
}

export function countViolations(violations: readonly Violation[]): ViolationCounts {
  const counts: Record<string, Record<string, number>> = {};
  const sorted = [...violations].sort(
    (left, right) => left.file.localeCompare(right.file) || left.rule.localeCompare(right.rule),
  );
  for (const violation of sorted) {
    const fileCounts = counts[violation.file] ?? {};
    fileCounts[violation.rule] = (fileCounts[violation.rule] ?? 0) + 1;
    counts[violation.file] = fileCounts;
  }
  return counts;
}

/**
 * Groups over their allowance fail with every violation in the group, since a count cannot say which one is new.
 * Groups under it are reported so the baseline can be lowered to match.
 */
export function compareWithBaseline(
  violations: readonly Violation[],
  baseline: ViolationCounts,
): BaselineComparison {
  const groups = groupViolations(violations);
  const excess: ExcessGroup[] = [];
  for (const groupedViolations of groups.values()) {
    const { file, rule } = groupedViolations[0];
    const allowed = baseline[file]?.[rule] ?? 0;
    if (groupedViolations.length > allowed)
      excess.push({ file, rule, allowed, violations: groupedViolations });
  }

  const shrunk: ShrunkGroup[] = [];
  for (const [file, ruleCounts] of Object.entries(baseline)) {
    for (const [rule, allowed] of Object.entries(ruleCounts)) {
      const current = groups.get(groupKey(file, rule))?.length ?? 0;
      if (current < allowed) shrunk.push({ file, rule, allowed, current });
    }
  }
  return { excess, shrunk };
}

export function parseBaseline(json: string): ViolationCounts {
  return violationCountsSchema.parse(JSON.parse(json));
}

function describeComparison(checkName: string, comparison: BaselineComparison): string[] {
  const lines: string[] = [];
  for (const group of comparison.excess) {
    lines.push(
      `${group.file}: ${group.rule} — ${group.violations.length} found, baseline allows ${group.allowed}`,
    );
    for (const violation of group.violations)
      lines.push(`  ${group.file}:${violation.line} ${violation.message}`);
  }
  for (const group of comparison.shrunk) {
    lines.push(
      `${group.file}: ${group.rule} — down to ${group.current} from ${group.allowed}; lower the baseline with \`npm run ${checkName} -- --update-baseline\``,
    );
  }
  return lines;
}

type BaselineCheck = {
  checkName: string;
  baselinePath: string;
  violations: readonly Violation[];
  mode: 'check' | 'update-baseline';
};

/**
 * Fails on violations beyond the baseline and on a baseline that is higher than the code now needs, so it only
 * ever shrinks. Updating writes the current counts, and refuses while any group is over its allowance.
 */
export async function enforceBaseline(check: BaselineCheck): Promise<boolean> {
  const { checkName, baselinePath, violations, mode } = check;
  if (!existsSync(baselinePath)) {
    if (mode === 'check') {
      console.error(
        `${baselinePath} is missing; create it with \`npm run ${checkName} -- --update-baseline\`.`,
      );
      return false;
    }
    await writeBaseline(baselinePath, violations);
    console.log(
      `${checkName}: created ${baselinePath} with ${violations.length} existing violations.`,
    );
    return true;
  }

  const comparison = compareWithBaseline(
    violations,
    parseBaseline(await readFile(baselinePath, 'utf8')),
  );
  if (mode === 'update-baseline') {
    if (comparison.excess.length) {
      console.error(
        describeComparison(checkName, { excess: comparison.excess, shrunk: [] }).join('\n'),
      );
      console.error(`${checkName}: fix the violations above; the baseline only shrinks.`);
      return false;
    }
    await writeBaseline(baselinePath, violations);
    console.log(
      `${checkName}: ${baselinePath} now allows ${violations.length} existing violations.`,
    );
    return true;
  }

  const report = describeComparison(checkName, comparison);
  if (report.length) {
    console.error(report.join('\n'));
    return false;
  }
  console.log(`${checkName}: no violations beyond the ${violations.length} in ${baselinePath}.`);
  return true;
}

async function writeBaseline(
  baselinePath: string,
  violations: readonly Violation[],
): Promise<void> {
  await writeFile(baselinePath, `${JSON.stringify(countViolations(violations), null, 2)}\n`);
}

export function baselineMode(argumentList: readonly string[]): BaselineCheck['mode'] {
  return argumentList.includes('--update-baseline') ? 'update-baseline' : 'check';
}
