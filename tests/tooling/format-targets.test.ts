import { expect, it } from 'vitest';
import {
  groupByFormatter,
  parseFormattedPaths,
  pinnedRuffVersion,
} from '../../scripts/review/format-targets';

it('sends each file to the formatter for its language and keeps the rest aside', () => {
  const targets = groupByFormatter([
    'app/ledger/PeopleFields.tsx',
    'domain/retry-after.ts',
    'scripts/build/patch-native.mjs',
    'security/scan-static.py',
    'ios/App/App/AppDelegate.swift',
    'docs/status/implementation-progress.md',
  ]);

  expect(targets).toEqual({
    filesByFormatter: {
      prettier: [
        'app/ledger/PeopleFields.tsx',
        'domain/retry-after.ts',
        'scripts/build/patch-native.mjs',
      ],
      ruff: ['security/scan-static.py'],
      'swift-format': ['ios/App/App/AppDelegate.swift'],
    },
    unsupportedFiles: ['docs/status/implementation-progress.md'],
  });
});

it('reads the formatted-paths list and refuses a path listed twice', () => {
  expect(parseFormattedPaths('["a.ts", "b.py"]')).toEqual(['a.ts', 'b.py']);
  expect(parseFormattedPaths('[]')).toEqual([]);
  expect(() => parseFormattedPaths('["a.ts", "a.ts"]')).toThrow(/more than once: a\.ts/);
  expect(() => parseFormattedPaths('["a.ts", ""]')).toThrow();
  expect(() => parseFormattedPaths('{"a.ts": true}')).toThrow();
});

it('reads exactly one exact ruff pin from the requirements file', () => {
  expect(pinnedRuffVersion('# formatter\nruff==0.17.1\n')).toBe('0.17.1');
  expect(() => pinnedRuffVersion('ruff>=0.17\n')).toThrow(/found 0/);
  expect(() => pinnedRuffVersion('ruff==0.17.1\nruff==0.16.0\n')).toThrow(/found 2/);
});
