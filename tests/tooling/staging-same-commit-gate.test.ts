import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  describeSuiteRunRecording,
  deviceSuiteOutcome,
  iosSuiteOutcome,
  readSuiteCheckout,
  readSuiteRun,
  recordDecidedSuiteRun,
  recordSuiteRun,
  statusEntryPaths,
  suiteRunsDirectory,
  type SuiteRun,
} from '../../scripts/device/suite-runs';
import {
  sameCommitGaps,
  type CheckWorkflowRun,
} from '../../scripts/operations/staging/same-commit-gate';
import { installedApkMismatch, narrowingArguments } from '../device/helpers/suite-run-reporter';
import { webSourceHashes } from '../../scripts/build/web-build-evidence';
import { writeAndroidBuildEvidence } from '../../scripts/build/native-build-evidence';
import type { RunAdb } from '../../scripts/device/android/physical-device';

// The staging run's same-commit gate: CI and both local device suites must have passed on the commit the release
// candidate was built from. Suite records are written to throwaway git clones; gh and docker are stand-ins.

const repositoryDirectory = resolve(__dirname, '../..');
const stagingScripts = resolve(repositoryDirectory, 'infra/scripts/staging');
const commit = 'c'.repeat(40);
const finishedAt = '2026-10-24T09:00:00.000Z';
const candidateImage = `asia-northeast3-docker.pkg.dev/speely-staging/speely/server@sha256:${'b'.repeat(64)}`;

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function temporaryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'speely-same-commit-gate-'));
  temporaryRoots.push(root);
  return root;
}

function git(directory: string, ...args: string[]): string {
  return execFileSync(
    'git',
    ['-C', directory, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
    { encoding: 'utf8' },
  ).trim();
}

/** A clone with one committed file, its head commit, and a second worktree of it. */
function clone(): { directory: string; worktree: string; head: string } {
  const root = temporaryRoot();
  const directory = join(root, 'clone');
  execFileSync('git', ['init', '-q', directory]);
  writeFileSync(join(directory, 'app.ts'), 'export {};\n');
  git(directory, 'add', 'app.ts');
  git(directory, 'commit', '-q', '-m', 'app');
  const worktree = join(root, 'worktree');
  git(directory, 'worktree', 'add', '-q', '--detach', worktree);
  return { directory, worktree, head: git(directory, 'rev-parse', 'HEAD') };
}

const passedCheckRun: CheckWorkflowRun = {
  id: 41,
  status: 'completed',
  conclusion: 'success',
  jobs: [
    { name: 'lint', conclusion: 'success' },
    { name: 'browser-e2e', conclusion: 'success' },
  ],
};

function suiteRun(suite: SuiteRun['suite'], outcome: SuiteRun['outcome']): SuiteRun {
  return { commit, suite, outcome, finishedAt };
}

const passedSuites = {
  'android-device': suiteRun('android-device', 'passed'),
  'ios-simulator': suiteRun('ios-simulator', 'passed'),
};

describe('sameCommitGaps', () => {
  it('is empty when CI and both device suites passed on the commit', () => {
    expect(sameCommitGaps({ commit, checkRun: passedCheckRun, suiteRuns: passedSuites })).toEqual(
      [],
    );
  });

  it('names a missing CI push run and the command that lists the commit’s runs', () => {
    const [gap] = sameCommitGaps({ commit, checkRun: undefined, suiteRuns: passedSuites });
    expect(gap).toContain(`never ran on ${commit} as a push to dev or main`);
    expect(gap).toContain(`gh run list --workflow check.yml --commit ${commit}`);
  });

  it('refuses a run still in progress, and one whose jobs did not all pass', () => {
    const running = sameCommitGaps({
      commit,
      checkRun: { ...passedCheckRun, status: 'in_progress', conclusion: null },
      suiteRuns: passedSuites,
    });
    expect(running).toEqual([expect.stringContaining('gh run watch 41')]);

    const failedJob = sameCommitGaps({
      commit,
      checkRun: {
        ...passedCheckRun,
        conclusion: 'failure',
        jobs: [
          { name: 'lint', conclusion: 'success' },
          { name: 'browser-e2e', conclusion: 'failure' },
        ],
      },
      suiteRuns: passedSuites,
    });
    expect(failedJob).toEqual([expect.stringContaining('browser-e2e: failure')]);
    expect(failedJob[0]).toContain('gh run view 41 --log-failed');
  });

  it('refuses a successful run that reports a skipped job or no job at all', () => {
    for (const jobs of [[{ name: 'lint', conclusion: 'skipped' }], []]) {
      expect(
        sameCommitGaps({ commit, checkRun: { ...passedCheckRun, jobs }, suiteRuns: passedSuites }),
      ).toHaveLength(1);
    }
  });

  it('names each suite with no recorded run, or whose last run failed, with its command', () => {
    const gaps = sameCommitGaps({
      commit,
      checkRun: passedCheckRun,
      suiteRuns: {
        'android-device': undefined,
        'ios-simulator': suiteRun('ios-simulator', 'failed'),
      },
    });
    expect(gaps).toEqual([
      `the Android device suite has no full run recorded on ${commit}: in a clean checkout of ${commit}, run npm run test:device`,
      expect.stringContaining(
        `the iOS simulator suite's last full run on ${commit} failed (${finishedAt})`,
      ),
    ]);
    expect(gaps[1]).toContain('npx tsx scripts/device/ios/ios-suite.ts');
  });
});

describe('suite run records', () => {
  it('records a full run on its commit, readable from every worktree of the clone', async () => {
    const { directory, worktree, head } = clone();
    const startedOn = await readSuiteCheckout(worktree);
    expect(startedOn).toEqual({ type: 'clean', commit: head });

    const recording = await recordSuiteRun({
      repositoryDirectory: worktree,
      suite: 'android-device',
      startedOn,
      outcome: 'passed',
      finishedAt: new Date(finishedAt),
    });
    expect(recording.type).toBe('recorded');

    const records = await suiteRunsDirectory(directory);
    expect(records).toBe(await suiteRunsDirectory(worktree));
    expect(await readSuiteRun(records, head, 'android-device')).toEqual({
      commit: head,
      suite: 'android-device',
      outcome: 'passed',
      finishedAt,
    });
    expect(await readSuiteRun(records, head, 'ios-simulator')).toBeUndefined();
  });

  it('holds only commit, suite, outcome and time', async () => {
    const { directory, head } = clone();
    await recordSuiteRun({
      repositoryDirectory: directory,
      suite: 'ios-simulator',
      startedOn: await readSuiteCheckout(directory),
      outcome: 'failed',
      finishedAt: new Date(finishedAt),
    });
    const path = join(await suiteRunsDirectory(directory), head, 'ios-simulator.json');
    expect(Object.keys(JSON.parse(readFileSync(path, 'utf8')))).toEqual([
      'commit',
      'suite',
      'outcome',
      'finishedAt',
    ]);
  });

  it('lets a later full run replace an earlier pass, so a pass then a failure gates', async () => {
    const { directory, head } = clone();
    for (const outcome of ['passed', 'failed'] as const)
      await recordSuiteRun({
        repositoryDirectory: directory,
        suite: 'android-device',
        startedOn: await readSuiteCheckout(directory),
        outcome,
        finishedAt: new Date(finishedAt),
      });
    const run = await readSuiteRun(await suiteRunsDirectory(directory), head, 'android-device');
    expect(run?.outcome).toBe('failed');
  });

  it('records nothing for a run that started on changes outside the commit', async () => {
    const { directory, head } = clone();
    writeFileSync(join(directory, 'app.ts'), 'export const changed = 1;\n');
    writeFileSync(join(directory, 'untracked.ts'), 'export {};\n');
    const startedOn = await readSuiteCheckout(directory);
    expect(startedOn).toEqual({
      type: 'modified',
      commit: head,
      paths: ['app.ts', 'untracked.ts'],
    });

    const recording = await recordSuiteRun({
      repositoryDirectory: directory,
      suite: 'android-device',
      startedOn,
      outcome: 'passed',
      finishedAt: new Date(finishedAt),
    });
    expect(recording).toEqual({
      type: 'not-recorded',
      reason: `the run started on changes not in ${head}: app.ts, untracked.ts`,
    });
    expect(
      await readSuiteRun(await suiteRunsDirectory(directory), head, 'android-device'),
    ).toBeUndefined();
  });

  it('ignores only the agent harness files the trail installer rewrites', async () => {
    const { directory, head } = clone();
    mkdirSync(join(directory, '.claude'));
    writeFileSync(join(directory, '.claude/settings.json'), '{}\n');
    expect(await readSuiteCheckout(directory)).toEqual({ type: 'clean', commit: head });
  });

  it('records nothing when the checkout moved to another commit during the run', async () => {
    const { directory, head } = clone();
    const startedOn = await readSuiteCheckout(directory);
    git(directory, 'commit', '-q', '--allow-empty', '-m', 'moved');
    const recording = await recordSuiteRun({
      repositoryDirectory: directory,
      suite: 'ios-simulator',
      startedOn,
      outcome: 'passed',
      finishedAt: new Date(finishedAt),
    });
    expect(recording).toEqual({
      type: 'not-recorded',
      reason: `the checkout moved during the run, from ${head} to ${git(directory, 'rev-parse', 'HEAD')}`,
    });
  });

  it('records nothing when the tree changed during the run, naming the changed paths', async () => {
    const { directory } = clone();
    const startedOn = await readSuiteCheckout(directory);
    writeFileSync(join(directory, 'app.ts'), 'export const changed = 1;\n');
    const recording = await recordSuiteRun({
      repositoryDirectory: directory,
      suite: 'android-device',
      startedOn,
      outcome: 'passed',
      finishedAt: new Date(finishedAt),
    });
    expect(recording).toEqual({
      type: 'not-recorded',
      reason: 'the tree changed during the run: app.ts',
    });
  });

  it('counts a rename out of the harness files as a change to the tree', async () => {
    const { directory, head } = clone();
    mkdirSync(join(directory, '.claude'));
    writeFileSync(join(directory, '.claude/notes.ts'), 'export {};\n');
    git(directory, 'add', '.claude/notes.ts');
    git(directory, 'commit', '-q', '-m', 'harness');
    git(directory, 'mv', '.claude/notes.ts', 'notes.ts');
    expect(await readSuiteCheckout(directory)).toEqual({
      type: 'modified',
      commit: git(directory, 'rev-parse', 'HEAD'),
      paths: ['notes.ts', '.claude/notes.ts'],
    });
    expect(head).not.toBe(git(directory, 'rev-parse', 'HEAD'));
  });

  it('reads both paths of a rename or copy from porcelain -z output', () => {
    expect(
      statusEntryPaths(
        'R  new name.ts\0old name.ts\0 M app.ts\0?? .claude/x.json\0C  copy.ts\0source.ts\0',
      ),
    ).toEqual([
      ['new name.ts', 'old name.ts'],
      ['app.ts'],
      ['.claude/x.json'],
      ['copy.ts', 'source.ts'],
    ]);
  });

  it('records a decided run, and returns the reason of a skipped one without writing', async () => {
    const { directory, head } = clone();
    const options = {
      repositoryDirectory: directory,
      suite: 'android-device' as const,
      startedOn: await readSuiteCheckout(directory),
      finishedAt: new Date(finishedAt),
    };
    expect(
      await recordDecidedSuiteRun({
        ...options,
        decision: { type: 'skip', reason: 'no test ran' },
      }),
    ).toEqual({ type: 'not-recorded', reason: 'no test ran' });
    expect(
      await readSuiteRun(await suiteRunsDirectory(directory), head, 'android-device'),
    ).toBeUndefined();
    const recording = await recordDecidedSuiteRun({
      ...options,
      decision: { type: 'record', outcome: 'failed' },
    });
    expect(recording.type === 'recorded' && recording.run.outcome).toBe('failed');
  });

  it('keeps the cases that passed after a stall retry in the record and its description', async () => {
    const { directory, head } = clone();
    const recording = await recordDecidedSuiteRun({
      repositoryDirectory: directory,
      suite: 'ios-simulator',
      startedOn: await readSuiteCheckout(directory),
      decision: { type: 'record', outcome: 'passed', stallRetried: ['password'] },
      finishedAt: new Date(finishedAt),
    });
    expect(
      await readSuiteRun(await suiteRunsDirectory(directory), head, 'ios-simulator'),
    ).toMatchObject({ outcome: 'passed', stallRetried: ['password'] });
    expect(describeSuiteRunRecording(recording)).toContain(
      'ios-simulator passed on ' + head + ', after a stall retry of password',
    );
  });

  it('leaves stallRetried out of an iOS record when no case retried', async () => {
    const { directory, head } = clone();
    await recordDecidedSuiteRun({
      repositoryDirectory: directory,
      suite: 'ios-simulator',
      startedOn: await readSuiteCheckout(directory),
      decision: { type: 'record', outcome: 'passed', stallRetried: [] },
      finishedAt: new Date(finishedAt),
    });
    const recordPath = join(await suiteRunsDirectory(directory), head, 'ios-simulator.json');
    expect(Object.keys(JSON.parse(readFileSync(recordPath, 'utf8')))).toEqual([
      'commit',
      'suite',
      'outcome',
      'finishedAt',
    ]);
  });

  it('refuses a record filed under another commit or suite', async () => {
    const root = temporaryRoot();
    mkdirSync(join(root, commit));
    writeFileSync(
      join(root, commit, 'android-device.json'),
      JSON.stringify({ ...suiteRun('ios-simulator', 'passed') }),
    );
    await expect(readSuiteRun(root, commit, 'android-device')).rejects.toThrow(
      'records ios-simulator',
    );
  });
});

describe('the device suite reporter', () => {
  const runner = ['/usr/local/bin/node', '/repo/node_modules/.bin/playwright', 'test'];

  it('counts only a run that names nothing but its config as full', () => {
    expect(narrowingArguments([...runner, '-c', 'playwright.device.config.ts'])).toEqual([]);
    expect(narrowingArguments([...runner, '--config=playwright.device.config.ts'])).toEqual([]);
    expect(
      narrowingArguments([
        ...runner,
        '-c',
        'playwright.device.config.ts',
        'tests/device/jev.spec.ts',
      ]),
    ).toEqual(['tests/device/jev.spec.ts']);
    expect(narrowingArguments([...runner, '-c', 'x.ts', '--grep', 'sign-in'])).toEqual([
      '--grep',
      'sign-in',
    ]);
    expect(narrowingArguments(['/usr/local/bin/node', 'other.js'])).toHaveLength(1);
  });

  it('records a full run’s outcome, and nothing for a narrowed, interrupted, empty or skipping run', () => {
    const full = { narrowing: [], ranCount: 12, skippedCount: 0 };
    expect(deviceSuiteOutcome({ ...full, status: 'passed' })).toEqual({
      type: 'record',
      outcome: 'passed',
    });
    expect(deviceSuiteOutcome({ ...full, status: 'failed' })).toEqual({
      type: 'record',
      outcome: 'failed',
    });
    expect(deviceSuiteOutcome({ ...full, status: 'timedout' })).toEqual({
      type: 'record',
      outcome: 'failed',
    });
    // A worker crash or failed beforeAll reports the remaining tests as skipped; the failure still counts.
    expect(deviceSuiteOutcome({ ...full, status: 'failed', skippedCount: 3 })).toEqual({
      type: 'record',
      outcome: 'failed',
    });
    for (const narrowed of [
      { ...full, status: 'passed' as const, narrowing: ['--grep', 'x'] },
      { ...full, status: 'interrupted' as const },
      { ...full, status: 'failed' as const, ranCount: 0 },
      { ...full, status: 'passed' as const, skippedCount: 1 },
    ])
      expect(deviceSuiteOutcome(narrowed).type).toBe('skip');
  });
});

describe('iosSuiteOutcome', () => {
  const full: Parameters<typeof iosSuiteOutcome>[0] = {
    device: 'iphone',
    only: undefined,
    experiment: undefined,
    interrupted: false,
    ranCount: 30,
    casesCount: 30,
    allPassed: true,
    stallRetried: [],
  };

  it('leaves the gate to the iPhone run when the suite ran on the iPad', () => {
    expect(iosSuiteOutcome({ ...full, device: 'ipad' })).toEqual({
      type: 'skip',
      reason: '--device ipad: the gate records the iPhone run',
    });
  });

  it('records a pass only when every case ran and passed', () => {
    expect(iosSuiteOutcome(full)).toEqual({ type: 'record', outcome: 'passed', stallRetried: [] });
    expect(iosSuiteOutcome({ ...full, allPassed: false })).toEqual({
      type: 'record',
      outcome: 'failed',
      stallRetried: [],
    });
    expect(iosSuiteOutcome({ ...full, ranCount: 29 })).toEqual({
      type: 'record',
      outcome: 'failed',
      stallRetried: [],
    });
  });

  it('records a pass after a bounded stall retry as a pass that names the retried cases', () => {
    expect(iosSuiteOutcome({ ...full, stallRetried: ['password'] })).toEqual({
      type: 'record',
      outcome: 'passed',
      stallRetried: ['password'],
    });
  });

  it('records nothing for a stall-experiment run, whose build or simulator is not the suite one', () => {
    expect(iosSuiteOutcome({ ...full, experiment: 'bare-auth-fields' })).toEqual({
      type: 'skip',
      reason: '--experiment bare-auth-fields changed the build or simulator',
    });
  });

  it('records nothing for an --only, interrupted or empty run', () => {
    expect(iosSuiteOutcome({ ...full, only: 'jev' })).toEqual({
      type: 'skip',
      reason: '--only ran a subset of the cases',
    });
    expect(iosSuiteOutcome({ ...full, interrupted: true })).toEqual({
      type: 'skip',
      reason: 'the run was interrupted',
    });
    expect(iosSuiteOutcome({ ...full, ranCount: 0 })).toEqual({
      type: 'skip',
      reason: 'no case ran',
    });
  });
});

describe('the installed APK’s build evidence', () => {
  const webSources = [
    'app/app.ts',
    'domain/ledger.ts',
    'package.json',
    'package-lock.json',
    'index.html',
    'vite.config.ts',
    'scripts/build/offline-shell-plugin.ts',
    'scripts/build/suite-auth-fields-plugin.ts',
    'tsconfig.json',
  ];
  const androidSources = [
    'android/build.gradle',
    'android/app/src/main/java/app/speely/diary/MainActivity.java',
    'android/app/src/test/java/app/speely/diary/QueueTest.java',
    'capacitor.config.json',
    'scripts/build/patch-native.mjs',
  ];

  /**
   * A checkout holding the sources both kinds of build evidence hash, and a phone whose base APK carries the
   * evidence a build of it now would (web from native-debug.ts, Android from Gradle), without the kinds in `omit`.
   */
  async function checkoutAndPhone(
    omit: ReadonlyArray<'web' | 'android'> = [],
    beforeBuild: (root: string) => void = () => undefined,
    webEvidenceFields: Readonly<Record<string, unknown>> = {},
  ) {
    const root = temporaryRoot();
    for (const file of [...webSources, ...androidSources]) {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), `// ${file}\n`);
    }
    execFileSync('git', ['init', '-q', root]);
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'sources');
    beforeBuild(root);
    const assets = join(root, 'apk/assets/public');
    mkdirSync(assets, { recursive: true });
    writeFileSync(join(assets, 'index.js'), '');
    if (!omit.includes('web'))
      writeFileSync(
        join(assets, 'speely-web-build.json'),
        JSON.stringify({
          version: 1,
          sourceSha256: await webSourceHashes(root),
          ...webEvidenceFields,
        }),
      );
    if (!omit.includes('android'))
      expect(await writeAndroidBuildEvidence('apk/assets', root)).toBe('written');
    execFileSync('zip', ['-q', '-r', join(root, 'base.apk'), 'assets'], { cwd: join(root, 'apk') });
    const runAdb: RunAdb = async (...args) => {
      if (args[0] === 'shell') return { stdout: 'package:/data/app/speely/base.apk\n' };
      execFileSync('cp', [join(root, 'base.apk'), args[2]]);
      return { stdout: '' };
    };
    return { root, runAdb };
  }

  const refusal = 'the installed APK was not shown to be built from this tree';

  it('passes an APK built from this tree', async () => {
    const { root, runAdb } = await checkoutAndPhone();
    expect(await installedApkMismatch(runAdb, root)).toBeUndefined();
  });

  it('refuses an APK whose web build is the iOS suite’s bare auth-field variant', async () => {
    const { root, runAdb } = await checkoutAndPhone([], undefined, { authFields: 'bare' });
    expect(await installedApkMismatch(runAdb, root)).toContain(
      'Web build has bare auth fields, not the product ones this check expects',
    );
  });

  it('checks the evidence against the checkout’s top level from the device config’s test directory', async () => {
    const { root, runAdb } = await checkoutAndPhone();
    const testDirectory = join(root, 'tests/device');
    mkdirSync(testDirectory, { recursive: true });
    expect(await installedApkMismatch(runAdb, testDirectory)).toBeUndefined();
  });

  it('refuses an APK built from other web sources, naming the file that differs', async () => {
    const { root, runAdb } = await checkoutAndPhone();
    writeFileSync(join(root, 'app/app.ts'), 'export const changed = 1;\n');
    expect(await installedApkMismatch(runAdb, root)).toMatch(
      /^the installed APK was not shown to be built from this tree \(.*app\/app\.ts.*\); build and install it/,
    );
  });

  it('refuses an APK whose web sources match but whose Java, Capacitor config or native patch do not', async () => {
    for (const file of [
      'android/app/src/main/java/app/speely/diary/MainActivity.java',
      'capacitor.config.json',
      'scripts/build/patch-native.mjs',
    ]) {
      const { root, runAdb } = await checkoutAndPhone();
      writeFileSync(join(root, file), '// changed on another commit\n');
      expect(await installedApkMismatch(runAdb, root)).toBe(
        `${refusal} (Android build differs from current source: ${file}); build and install it from this checkout (infra/README.md, 같은 커밋 게이트), then run again`,
      );
    }
  });

  it('refuses an APK built with an untracked Android source the tree no longer has', async () => {
    const extra = 'android/app/src/main/java/app/speely/diary/Extra.java';
    const { root, runAdb } = await checkoutAndPhone([], checkout =>
      writeFileSync(join(checkout, extra), '// built, never committed\n'),
    );
    rmSync(join(root, extra));
    expect(await installedApkMismatch(runAdb, root)).toContain(
      `Android build differs from current source: ${extra}`,
    );
  });

  it('builds with a tracked Android source deleted from the tree, and that APK is refused once it is back', async () => {
    const deleted = 'android/build.gradle';
    const { root, runAdb } = await checkoutAndPhone([], checkout =>
      rmSync(join(checkout, deleted)),
    );
    git(root, 'checkout', '--', deleted);
    expect(await installedApkMismatch(runAdb, root)).toContain(
      `Android build differs from current source: ${deleted}`,
    );
  });

  it('ignores Android test sources, which never reach the APK', async () => {
    const { root, runAdb } = await checkoutAndPhone();
    writeFileSync(join(root, 'android/app/src/test/java/app/speely/diary/QueueTest.java'), '//\n');
    expect(await installedApkMismatch(runAdb, root)).toBeUndefined();
  });

  it('refuses an APK that carries either kind of build evidence alone', async () => {
    for (const omitted of ['web', 'android'] as const) {
      const { root, runAdb } = await checkoutAndPhone([omitted]);
      expect(await installedApkMismatch(runAdb, root)).toContain(refusal);
    }
  });

  it('writes no Android evidence outside a checkout’s top level, and removes an earlier build’s', async () => {
    const root = temporaryRoot();
    mkdirSync(join(root, 'generated'));
    writeFileSync(join(root, 'generated/speely-native-build.json'), '{}');
    expect(await writeAndroidBuildEvidence('generated', root)).toBe('not-a-checkout');
    expect(() => readFileSync(join(root, 'generated/speely-native-build.json'))).toThrow('ENOENT');
    const { root: checkout } = await checkoutAndPhone();
    mkdirSync(join(checkout, 'nested'));
    expect(await writeAndroidBuildEvidence('generated', join(checkout, 'nested'))).toBe(
      'not-a-checkout',
    );
  });
});

type ShellOutcome = {
  readonly status: number | null;
  readonly output: string;
  readonly ghCalls: string;
};

/**
 * Sources the staging scripts with docker answering the candidate's SPEELY_RELEASE, a stand-in gh answering
 * the check workflow's runs, and the gate's entry point run for real in the clone.
 */
function gateShell(options: {
  clone: string;
  release: string;
  checkRuns: unknown;
  checkJobs: unknown;
  body: string;
}): ShellOutcome {
  const root = temporaryRoot();
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(root, 'runs.json'), JSON.stringify(options.checkRuns));
  writeFileSync(join(root, 'jobs.json'), JSON.stringify(options.checkJobs));
  writeFileSync(
    join(bin, 'gh'),
    [
      '#!/bin/bash',
      `echo "GH $*" >>"${root}/gh-calls"`,
      `case "$2" in *'/runs?head_sha='*) cat "${root}/runs.json" ;; */jobs*) cat "${root}/jobs.json" ;; *) exit 1 ;; esac`,
    ].join('\n'),
  );
  chmodSync(join(bin, 'gh'), 0o755);
  const config = JSON.stringify({ config: { Env: [`SPEELY_RELEASE=${options.release}`] } });
  const script = [
    'set -euo pipefail',
    'exec 2>&1',
    `source "${stagingScripts}/common.sh"`,
    `source "${stagingScripts}/upgrade.sh"`,
    `source "${stagingScripts}/run.sh"`,
    `source "${stagingScripts}/steps.sh"`,
    `repository_directory="${options.clone}"`,
    `staging_directory="${root}/staging"`,
    `run_log="${root}/staging/run.log"`,
    'gcloud() { :; }',
    `docker() { echo '${config}'; }`,
    `run_tsx() { (cd "$repository_directory" && command npx tsx "${repositoryDirectory}/$1" "\${@:2}"); }`,
    options.body,
  ].join('\n');
  const outcome = spawnSync('/bin/bash', ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` },
  });
  let ghCalls = '';
  try {
    ghCalls = readFileSync(join(root, 'gh-calls'), 'utf8');
  } catch {
    // gh was never called.
  }
  return { status: outcome.status, output: outcome.stdout + outcome.stderr, ghCalls };
}

const pushRuns = {
  workflow_runs: [
    { id: 40, status: 'completed', conclusion: 'failure', created_at: '2026-10-24T07:00:00Z' },
    { id: 41, status: 'completed', conclusion: 'success', created_at: '2026-10-24T08:00:00Z' },
  ],
};

const passedJobs = { jobs: [{ name: 'lint', conclusion: 'success' }] };

async function recordPass(directory: string, suite: SuiteRun['suite']): Promise<void> {
  await recordSuiteRun({
    repositoryDirectory: directory,
    suite,
    startedOn: await readSuiteCheckout(directory),
    outcome: 'passed',
    finishedAt: new Date(finishedAt),
  });
}

describe('staging.sh run: the same-commit gate', () => {
  it('passes on the commit the candidate records, reading its latest push run of the check workflow', async () => {
    const { directory, head } = clone();
    await recordPass(directory, 'android-device');
    await recordPass(directory, 'ios-simulator');
    const { status, output, ghCalls } = gateShell({
      clone: directory,
      release: head.slice(0, 12),
      checkRuns: pushRuns,
      checkJobs: passedJobs,
      body: `check_same_commit_gate "${candidateImage}"`,
    });
    expect(output).toContain(`the same-commit gate: CI and both device suites passed on ${head}`);
    expect(status).toBe(0);
    expect(ghCalls).toContain(
      `GH api repos/{owner}/{repo}/actions/workflows/check.yml/runs?head_sha=${head}&event=push&per_page=100`,
    );
    expect(ghCalls).toContain('GH api repos/{owner}/{repo}/actions/runs/41/jobs?per_page=100');
  });

  it('refuses before anything is created, naming every missing pass and its command', async () => {
    const { directory, head } = clone();
    await recordPass(directory, 'ios-simulator');
    const { status, output } = gateShell({
      clone: directory,
      release: head.slice(0, 12),
      checkRuns: { workflow_runs: [] },
      checkJobs: passedJobs,
      body: [
        'step_up() { echo "UP CALLED"; }',
        'step_down() { echo "DOWN CALLED"; }',
        'check_up_inputs() { :; }',
        `run_acceptance "${candidateImage}"`,
      ].join('\n'),
    });
    expect(output).toContain(`never ran on ${head} as a push to dev or main`);
    expect(output).toContain(`the Android device suite has no full run recorded on ${head}`);
    expect(output).toContain('run npm run test:device');
    expect(output).not.toContain('the iOS simulator suite');
    expect(output).toContain(
      `the same-commit gate did not pass on ${head}, the commit the release candidate ${candidateImage} was built from. Nothing was created.`,
    );
    expect(output).not.toContain('UP CALLED');
    expect(output).not.toContain('DOWN CALLED');
    expect(status).toBe(1);
  });

  it('refuses a candidate whose image records no commit', () => {
    const { directory } = clone();
    const { status, output } = gateShell({
      clone: directory,
      release: 'unknown',
      checkRuns: pushRuns,
      checkJobs: passedJobs,
      body: `check_same_commit_gate "${candidateImage}"`,
    });
    expect(output).toContain(`the release candidate ${candidateImage} records no git revision`);
    expect(status).toBe(1);
  });
});

/** The clone with a second commit on top, so the candidate (its first commit) is no longer HEAD. */
function cloneMovedPastCandidate(): { directory: string; candidate: string } {
  const { directory, head } = clone();
  writeFileSync(join(directory, 'later.ts'), 'export {};\n');
  git(directory, 'add', 'later.ts');
  git(directory, 'commit', '-q', '-m', 'later');
  return { directory, candidate: head };
}

/** run_acceptance with up, down and the gate as stand-ins; `steps` stands in for the checks after up. */
function stubbedRun(steps = ''): string {
  return [
    'step_up() { echo "UP CALLED"; }',
    'step_down() { echo "DOWN CALLED"; }',
    'check_up_inputs() { :; }',
    'check_same_commit_gate() { :; }',
    'prepare_blind_session() { :; }',
    'check_phone_build_inputs() { :; }',
    'report_blind_session_triage() { :; }',
    steps,
    `run_acceptance "${candidateImage}"`,
  ].join('\n');
}

/** A resumed check's app step, with `candidate` recorded as up records it and every build a stand-in. */
function stubbedStep(step: 'step_phone' | 'step_ios', candidate = candidateImage): string {
  return [
    'release_candidate_file="$(mktemp)"',
    `echo "${candidate}" >"$release_candidate_file"`,
    'npm() { echo "NPM CALLED"; }',
    'staging_origin() { echo https://staging.speely.app; }',
    'acceptance_resend_key() { echo key; }',
    'SPEELY_PHYSICAL_SERIAL=serial',
    step,
  ].join('\n');
}

const stepConsequences = {
  step_phone: 'No phone case ran.',
  step_ios: 'No iOS case ran.',
} as const;

describe('staging.sh: the app builds come from the candidate commit', () => {
  const refusalHint = (commit: string): string =>
    `Run from one (e.g. git worktree add --detach <path> ${commit}).`;

  it('refuses a run from a checkout at another commit before anything is created', () => {
    const { directory, candidate } = cloneMovedPastCandidate();
    const { status, output } = gateShell({
      clone: directory,
      release: candidate.slice(0, 12),
      checkRuns: pushRuns,
      checkJobs: passedJobs,
      body: stubbedRun(),
    });
    expect(output).toContain(
      `this checkout is at ${git(directory, 'rev-parse', 'HEAD')}, not ${candidate}`,
    );
    expect(output).toContain(`${refusalHint(candidate)} Nothing was created.`);
    expect(output).not.toContain('UP CALLED');
    expect(output).not.toContain('DOWN CALLED');
    expect(status).toBe(1);
  });

  it('refuses a run from a dirty checkout of the candidate, naming the changes', () => {
    const { directory, head } = clone();
    writeFileSync(join(directory, 'app.ts'), 'export const edited = 1;\n');
    writeFileSync(join(directory, 'untracked.ts'), 'export {};\n');
    const { status, output } = gateShell({
      clone: directory,
      release: head.slice(0, 12),
      checkRuns: pushRuns,
      checkJobs: passedJobs,
      body: stubbedRun(),
    });
    expect(output).toContain(`this checkout of ${head} has changes: app.ts untracked.ts\n`);
    expect(output).toContain(`${refusalHint(head)} Nothing was created.`);
    expect(output).not.toContain('UP CALLED');
    expect(status).toBe(1);
  });

  it('runs from a clean checkout of the candidate, whatever the agent harness rewrote', () => {
    const { directory, head } = clone();
    mkdirSync(join(directory, '.claude'));
    writeFileSync(join(directory, '.claude', 'settings.json'), '{}\n');
    mkdirSync(join(directory, '.trail'));
    writeFileSync(join(directory, '.trail', 'index'), 'x\n');
    const { status, output } = gateShell({
      clone: directory,
      release: head.slice(0, 12),
      checkRuns: pushRuns,
      checkJobs: passedJobs,
      body: stubbedRun('run_check_steps() { :; }\ntrace_acceptance_cases() { :; }'),
    });
    expect(output).toContain(`this checkout is a clean checkout of ${head}`);
    expect(output).toContain('UP CALLED');
    expect(status).toBe(0);
  });

  it.each(['step_phone', 'step_ios'] as const)(
    'refuses %s resumed from a checkout at another commit, building nothing',
    step => {
      const { directory, candidate } = cloneMovedPastCandidate();
      const { status, output } = gateShell({
        clone: directory,
        release: candidate.slice(0, 12),
        checkRuns: pushRuns,
        checkJobs: passedJobs,
        body: stubbedStep(step),
      });
      expect(output).toContain(`not ${candidate}`);
      expect(output).toContain(`${refusalHint(candidate)} ${stepConsequences[step]}`);
      expect(output).not.toContain('NPM CALLED');
      expect(status).toBe(1);
    },
  );

  it.each(['step_phone', 'step_ios'] as const)(
    'refuses %s resumed from a dirty checkout of the candidate, building nothing',
    step => {
      const { directory, head } = clone();
      writeFileSync(join(directory, 'app.ts'), 'export const edited = 1;\n');
      const { status, output } = gateShell({
        clone: directory,
        release: head.slice(0, 12),
        checkRuns: pushRuns,
        checkJobs: passedJobs,
        body: stubbedStep(step),
      });
      expect(output).toContain(`this checkout of ${head} has changes: app.ts\n`);
      expect(output).toContain(stepConsequences[step]);
      expect(output).not.toContain('NPM CALLED');
      expect(status).toBe(1);
    },
  );

  it.each(['step_phone', 'step_ios'] as const)(
    'refuses check --from at %s with no release candidate recorded, building nothing',
    step => {
      const { directory, head } = clone();
      const { status, output } = gateShell({
        clone: directory,
        release: head.slice(0, 12),
        checkRuns: pushRuns,
        checkJobs: passedJobs,
        body: stubbedStep(step, ''),
      });
      expect(output).toContain('no release candidate recorded in ');
      expect(output).toContain(`run infra/scripts/staging.sh up first. ${stepConsequences[step]}`);
      expect(output).not.toContain('NPM CALLED');
      expect(status).toBe(1);
    },
  );

  it.each(['step_phone', 'step_ios'] as const)(
    'says what %s left undone when the candidate image records no commit, not that nothing was created',
    step => {
      const { directory } = clone();
      const { status, output } = gateShell({
        clone: directory,
        release: 'unknown',
        checkRuns: pushRuns,
        checkJobs: passedJobs,
        body: stubbedStep(step),
      });
      expect(output).toContain(
        `records no git revision in SPEELY_RELEASE (got: unknown), so its commit is unknown. ${stepConsequences[step]}`,
      );
      expect(output).not.toContain('Nothing was created.');
      expect(output).not.toContain('NPM CALLED');
      expect(status).toBe(1);
    },
  );
});
