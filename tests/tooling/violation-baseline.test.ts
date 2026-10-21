import { expect, it } from 'vitest';
import {
  compareWithBaseline,
  countViolations,
  parseBaseline,
  type Violation,
} from '../../scripts/review/violation-baseline';

function violation(file: string, rule: string, line: number): Violation {
  return { file, rule, line, message: 'synthetic' };
}

it('counts violations per file and rule', () => {
  const counts = countViolations([
    violation('b.ts', 'one', 1),
    violation('a.ts', 'two', 2),
    violation('a.ts', 'two', 3),
    violation('a.ts', 'one', 4),
  ]);
  expect(counts).toEqual({ 'a.ts': { one: 1, two: 2 }, 'b.ts': { one: 1 } });
  expect(Object.keys(counts)).toEqual(['a.ts', 'b.ts']);
});

it('passes violations the baseline already allows', () => {
  const comparison = compareWithBaseline(
    [violation('a.ts', 'one', 1), violation('a.ts', 'one', 2)],
    { 'a.ts': { one: 2 } },
  );
  expect(comparison).toEqual({ excess: [], shrunk: [] });
});

it('fails a group over its allowance with every violation in it, and a rule the baseline never allowed', () => {
  const comparison = compareWithBaseline(
    [violation('a.ts', 'one', 1), violation('a.ts', 'one', 2), violation('b.ts', 'two', 5)],
    { 'a.ts': { one: 1 } },
  );
  expect(
    comparison.excess.map(group => [
      group.file,
      group.rule,
      group.allowed,
      group.violations.map(item => item.line),
    ]),
  ).toEqual([
    ['a.ts', 'one', 1, [1, 2]],
    ['b.ts', 'two', 0, [5]],
  ]);
});

it('reports groups that dropped below the baseline so it can only shrink', () => {
  const comparison = compareWithBaseline([violation('a.ts', 'one', 1)], {
    'a.ts': { one: 3 },
    'gone.ts': { two: 1 },
  });
  expect(comparison.excess).toEqual([]);
  expect(comparison.shrunk).toEqual([
    { file: 'a.ts', rule: 'one', allowed: 3, current: 1 },
    { file: 'gone.ts', rule: 'two', allowed: 1, current: 0 },
  ]);
});

it('rejects a baseline that is not a map of positive whole counts', () => {
  expect(parseBaseline('{"a.ts":{"one":2}}')).toEqual({ 'a.ts': { one: 2 } });
  expect(() => parseBaseline('{"a.ts":{"one":0}}')).toThrow();
  expect(() => parseBaseline('{"a.ts":{"one":1.5}}')).toThrow();
  expect(() => parseBaseline('[]')).toThrow();
});
