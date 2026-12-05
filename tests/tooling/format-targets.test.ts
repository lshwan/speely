import { expect, it } from 'vitest';
import {
  groupByFormatter,
  pinnedRuffVersion,
  repositoryFormatTargets,
} from '../../scripts/review/format-targets';

it('sends each file to the formatter for its language and keeps the rest aside', () => {
  const targets = groupByFormatter([
    'app/ledger/SampleFields.tsx',
    'domain/retry-after.ts',
    'scripts/build/patch-native.mjs',
    'security/scan-static.py',
    'ios/App/App/AppDelegate.swift',
    'docs/status/implementation-progress.md',
  ]);

  expect(targets).toEqual({
    filesByFormatter: {
      prettier: [
        'app/ledger/SampleFields.tsx',
        'domain/retry-after.ts',
        'scripts/build/patch-native.mjs',
      ],
      ruff: ['security/scan-static.py'],
      'swift-format': ['ios/App/App/AppDelegate.swift'],
    },
    unsupportedFiles: ['docs/status/implementation-progress.md'],
  });
});

it('formats every repository file in a formatted language except generated or vendored ones', () => {
  expect(
    repositoryFormatTargets([
      'app/SampleView.tsx',
      'experiments/server-model/eval-jev-chat.ts',
      'security/scan-static.py',
      'ios/App/App/AppDelegate.swift',
      'README.md',
      'android/app/build.gradle',
      '.trail/hook.cjs',
      '.claude/skills/impeccable/detector/detect-antipatterns-browser.js',
    ]),
  ).toEqual([
    'app/SampleView.tsx',
    'experiments/server-model/eval-jev-chat.ts',
    'security/scan-static.py',
    'ios/App/App/AppDelegate.swift',
  ]);
});

it('reads exactly one exact ruff pin from the requirements file', () => {
  expect(pinnedRuffVersion('# formatter\nruff==0.17.1\n')).toBe('0.17.1');
  expect(() => pinnedRuffVersion('ruff>=0.17\n')).toThrow(/found 0/);
  expect(() => pinnedRuffVersion('ruff==0.17.1\nruff==0.16.0\n')).toThrow(/found 2/);
});
