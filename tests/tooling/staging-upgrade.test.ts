import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Runs the upgrade rehearsal of infra/scripts/staging/upgrade.sh under /bin/bash with gcloud, docker, npm,
// adb, ssh and the builds stubbed as shell functions, so nothing reaches a cloud project, a registry or a phone.

const stagingScripts = resolve(__dirname, '../../infra/scripts/staging');
const repositoryDirectory = resolve(__dirname, '../..');
const previousDigest = `sha256:${'a'.repeat(64)}`;
const candidateDigest = `sha256:${'b'.repeat(64)}`;
const previousImage = `asia-northeast3-docker.pkg.dev/speely/speely/server@${previousDigest}`;
const candidateImage = `asia-northeast3-docker.pkg.dev/speely/speely/server@${candidateDigest}`;
const headCommit = execFileSync('git', ['-C', repositoryDirectory, 'rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type ShellOutcome = { readonly status: number | null; readonly output: string };

type Rehearsal = { readonly runDirectory: string; readonly run: (setup: string) => ShellOutcome };

function imageConfig(release: string | undefined): string {
  const environment = ['PATH=/usr/local/bin', ...(release ? [`SPEELY_RELEASE=${release}`] : [])];
  return JSON.stringify({ config: { Env: environment } });
}

function rehearsal(): Rehearsal {
  const root = mkdtempSync(join(tmpdir(), 'speely-staging-upgrade-'));
  temporaryRoots.push(root);
  const runDirectory = join(root, 'run');
  const run = (setup: string): ShellOutcome => {
    const script = [
      'set -euo pipefail',
      'exec 2>&1',
      `source "${stagingScripts}/common.sh"`,
      `source "${stagingScripts}/up.sh"`,
      `source "${stagingScripts}/upgrade.sh"`,
      `source "${stagingScripts}/steps.sh"`,
      `source "${stagingScripts}/cutover.sh"`,
      `repository_directory="${repositoryDirectory}"`,
      `staging_directory="${root}"`,
      `run_directory="${runDirectory}"`,
      `previous_release_image_file="${runDirectory}/previous-release-image"`,
      `previous_release_commit_file="${runDirectory}/previous-release-commit"`,
      `previous_app_sha256_file="${runDirectory}/previous-app-sha256"`,
      `previous_android_skipped_file="${runDirectory}/previous-android-skipped"`,
      `previous_ios_skipped_file="${runDirectory}/previous-ios-skipped"`,
      `upgrade_accounts_file="${runDirectory}/upgrade-accounts.jsonl"`,
      `previous_api_seed_email_file="${runDirectory}/previous-api-seed-email"`,
      `release_candidate_file="${runDirectory}/release-candidate"`,
      `planned_outages_file="${runDirectory}/planned-outages"`,
      `previous_release_build_directory="${root}/previous-release"`,
      'mkdir -p "$run_directory"',
      'staging_origin() { echo https://staging.speely.app; }',
      // Terraform's answers for the two expressions the production image is read from.
      'staging_value() { echo "VALUE $1" >&2; case "$1" in local.release_tag) echo production ;; *local.registry_host*) echo asia-northeast3-docker.pkg.dev/speely/speely/server ;; esac; }',
      'staging_resend_key=re_synthetic_staging_key',
      // The API seed records its account's email, as seed-previous-release.ts does.
      'run_tsx() { echo "CALL tsx $*"; case "$1" in *seed-previous-release.ts) echo seed@example.com >"$previous_api_seed_email_file" ;; esac; }',
      'speely_android_package() { echo app.speely.diary; }',
      // printenv sees only the environment npm was given, never a shell variable. A seed run keeps one account,
      // unless keep_no_account is set; seed_suite_status is what the suite exits with.
      'npm() { echo "CALL npm $* KEEP=$(printenv SPEELY_ACCEPTANCE_KEEP_ACCOUNTS || echo unset) LABEL=$(printenv SPEELY_ACCEPTANCE_RUN_LABEL) IN=$PWD"; keep="$(printenv SPEELY_ACCEPTANCE_KEEP_ACCOUNTS || true)"; [ -z "$keep" ] || [ -n "${keep_no_account:-}" ] || echo "{}" >>"$keep"; return "${seed_suite_status:-0}"; }',
      // tsx stays real, so the case lists are read from the tree's own module.
      'npx() { case "$*" in playwright*|*previous-release-android-install*|*staging-test-phone-check*) echo "CALL npx $* IN=$PWD";; *) command npx "$@";; esac; }',
      setup,
    ].join('\n');
    const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
    return { status: outcome.status, output: outcome.stdout + outcome.stderr };
  };
  return { runDirectory, run };
}

/** gcloud answering production's digest read, recording every call it gets. */
const productionRegistry = `gcloud() { echo "GCLOUD $*" >&2; [ "$1" = artifacts ] && echo ${previousDigest}; return 0; }`;

function dockerAnswering(config: string): string {
  return `docker() { echo "DOCKER $*" >&2; echo '${config}'; }`;
}

describe('staging upgrade rehearsal: the previous release', () => {
  it('reads the digest production runs from its registry, then the commit its SPEELY_RELEASE records', () => {
    const { run, runDirectory } = rehearsal();
    const { status, output } = run(
      [
        productionRegistry,
        dockerAnswering(imageConfig(headCommit.slice(0, 12))),
        'resolve_previous_release',
      ].join('\n'),
    );

    expect(output).toContain(
      'GCLOUD artifacts docker images describe asia-northeast3-docker.pkg.dev/speely/speely/server:production --project speely',
    );
    expect(output).toContain('VALUE local.release_tag');
    expect(output).toContain('VALUE "${local.registry_host}/speely/${local.name}/server"');
    expect(output).toContain(`DOCKER buildx imagetools inspect ${previousImage}`);
    expect(
      output.match(/^GCLOUD .*/gm)?.every(call => /describe|configure-docker/.test(call)),
    ).toBe(true);
    expect(status).toBe(0);
    expect(readFileSync(join(runDirectory, 'previous-release-image'), 'utf8').trim()).toBe(
      previousImage,
    );
    expect(readFileSync(join(runDirectory, 'previous-release-commit'), 'utf8').trim()).toBe(
      headCommit,
    );
  });

  it('reads SPEELY_RELEASE from the linux/amd64 image of an index with attestations', () => {
    const { run } = rehearsal();
    const index = JSON.stringify({
      'linux/amd64': JSON.parse(imageConfig(headCommit.slice(0, 12))),
      'unknown/unknown': {},
    });
    const { status, output } = run(
      [productionRegistry, dockerAnswering(index), 'resolve_previous_release'].join('\n'),
    );
    expect(output).toContain(`the previous release is ${headCommit}`);
    expect(status).toBe(0);
  });

  it('stops before anything is created when the image records no release', () => {
    for (const release of [undefined, 'unknown']) {
      const { run } = rehearsal();
      const { status, output } = run(
        [
          productionRegistry,
          dockerAnswering(imageConfig(release)),
          'resolve_previous_release',
        ].join('\n'),
      );
      expect(output).toContain('records no git revision in SPEELY_RELEASE');
      expect(output).toContain('Nothing was created.');
      expect(status).toBe(1);
    }
  });

  /** A clone whose origin holds one commit the clone has not fetched, on a branch it does not have. */
  function cloneBehindOrigin(): { clone: string; unfetched: string } {
    const root = mkdtempSync(join(tmpdir(), 'speely-staging-upgrade-git-'));
    temporaryRoots.push(root);
    const git = (directory: string, ...args: string[]) =>
      execFileSync(
        'git',
        ['-C', directory, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
        { encoding: 'utf8' },
      ).trim();
    const origin = join(root, 'origin');
    const clone = join(root, 'clone');
    execFileSync('git', ['init', '-q', origin]);
    git(origin, 'commit', '-q', '--allow-empty', '-m', 'dev');
    execFileSync('git', ['clone', '-q', origin, clone]);
    git(origin, 'checkout', '-q', '-b', 'main');
    git(origin, 'commit', '-q', '--allow-empty', '-m', 'promoted from main');
    return { clone, unfetched: git(origin, 'rev-parse', 'HEAD') };
  }

  it('fetches a previous release this checkout lacks, and needs it to exist only, not to be an ancestor', () => {
    const { clone, unfetched } = cloneBehindOrigin();
    const { run, runDirectory } = rehearsal();
    const { status, output } = run(
      [
        `repository_directory="${clone}"`,
        productionRegistry,
        dockerAnswering(imageConfig(unfetched.slice(0, 12))),
        'resolve_previous_release',
      ].join('\n'),
    );
    expect(output).toContain(`the previous release is ${unfetched}`);
    expect(readFileSync(join(runDirectory, 'previous-release-commit'), 'utf8').trim()).toBe(
      unfetched,
    );
    expect(status).toBe(0);
  });

  it('stops when the previous release is not found even after a fetch', () => {
    const { clone } = cloneBehindOrigin();
    const { run } = rehearsal();
    const { status, output } = run(
      [
        `repository_directory="${clone}"`,
        productionRegistry,
        dockerAnswering(imageConfig('0123456789ab')),
        'resolve_previous_release',
      ].join('\n'),
    );
    expect(output).toContain('is not in this checkout, even after git fetch origin');
    expect(output).toContain('Nothing was created.');
    expect(status).toBe(1);
  });

  it('stops when production answers no digest', () => {
    const { run } = rehearsal();
    const { status, output } = run('gcloud() { :; }\nresolve_previous_release');
    expect(output).toContain('could not read the digest production runs');
    expect(status).toBe(1);
  });
});

describe("staging upgrade rehearsal: the previous release's native Android libraries", () => {
  type Checkout = { readonly directory: string; readonly commit: string };

  /** A checkout whose .cache holds verified libraries, a stale lock and a CMake build directory made in it. */
  function checkoutWithNativeCache(): Checkout {
    const directory = mkdtempSync(join(tmpdir(), 'speely-staging-upgrade-checkout-'));
    temporaryRoots.push(directory);
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-C', directory, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
        { encoding: 'utf8' },
      ).trim();
    execFileSync('git', ['init', '-q', directory]);
    writeFileSync(join(directory, 'package.json'), '{}\n');
    // The previous release's own check, standing in for the manifest's input hashes: a stale manifest fails it.
    mkdirSync(join(directory, 'scripts/build'), { recursive: true });
    writeFileSync(
      join(directory, 'scripts/build/verify-native-android-ready.py'),
      "import sys\nsys.exit('stale' in open('.cache/native-android-ready/manifest.json').read())\n",
    );
    git('add', 'package.json', 'scripts');
    git('commit', '-q', '-m', 'previous release');
    const ready = join(directory, '.cache/native-android-ready');
    mkdirSync(join(ready, 'jni/arm64-v8a'), { recursive: true });
    writeFileSync(join(ready, 'manifest.json'), 'checkout manifest\n');
    writeFileSync(join(ready, 'jni/arm64-v8a/libcapllama_jni_v8.so'), 'checkout library\n');
    writeFileSync(join(ready, 'prepare.lock'), '4242\n');
    const build = join(directory, '.cache/private-native-android/arm64');
    mkdirSync(build, { recursive: true });
    writeFileSync(join(build, 'CMakeCache.txt'), `CMAKE_CACHEFILE_DIR:INTERNAL=${build}\n`);
    return { directory, commit: git('rev-parse', 'HEAD') };
  }

  function preparing(checkout: Checkout, ...steps: string[]): ShellOutcome {
    return rehearsal().run(
      [
        `repository_directory="${checkout.directory}"`,
        `echo "${checkout.commit}" >"$previous_release_commit_file"`,
        ...steps,
        'echo "TREE $(previous_release_tree)"',
      ].join('\n'),
    );
  }

  function preparedTreeOf(outcome: ShellOutcome): string {
    const tree = /^TREE (.+)$/m.exec(outcome.output)?.[1];
    if (!tree) throw new Error(`no prepared tree in:\n${outcome.output}`);
    return tree;
  }

  it('carries only the verified libraries, never the CMake build directories or a lock', () => {
    const checkout = checkoutWithNativeCache();
    const outcome = preparing(checkout, 'prepare_previous_release_tree');
    const tree = preparedTreeOf(outcome);
    expect(outcome.status).toBe(0);
    expect(readFileSync(join(tree, '.cache/native-android-ready/manifest.json'), 'utf8')).toBe(
      'checkout manifest\n',
    );
    expect(
      readFileSync(
        join(tree, '.cache/native-android-ready/jni/arm64-v8a/libcapllama_jni_v8.so'),
        'utf8',
      ),
    ).toBe('checkout library\n');
    expect(existsSync(join(tree, '.cache/native-android-ready/prepare.lock'))).toBe(false);
    expect(existsSync(join(tree, '.cache/private-native-android'))).toBe(false);
    expect(outcome.output).toMatch(new RegExp(`CALL npm ci .* IN=\\S*${checkout.commit}\\n`));
  });

  it("keeps the libraries an earlier preparation of the same release made over the checkout's", () => {
    const checkout = checkoutWithNativeCache();
    const outcome = preparing(
      checkout,
      'prepare_previous_release_tree >/dev/null',
      'echo "rebuilt manifest" >"$(previous_release_tree)/.cache/native-android-ready/manifest.json"',
      'echo "rebuilt library" >"$(previous_release_tree)/.cache/native-android-ready/jni/arm64-v8a/libcapllama_jni_v8.so"',
      'echo 4242 >"$(previous_release_tree)/.cache/native-android-ready/prepare.lock"',
      'prepare_previous_release_tree',
    );
    const tree = preparedTreeOf(outcome);
    expect(outcome.status).toBe(0);
    expect(readFileSync(join(tree, '.cache/native-android-ready/manifest.json'), 'utf8')).toBe(
      'rebuilt manifest\n',
    );
    expect(
      readFileSync(
        join(tree, '.cache/native-android-ready/jni/arm64-v8a/libcapllama_jni_v8.so'),
        'utf8',
      ),
    ).toBe('rebuilt library\n');
    expect(existsSync(join(tree, '.cache/native-android-ready/prepare.lock'))).toBe(false);
    expect(existsSync(join(tree, '../../previous-release-native-android-ready'))).toBe(false);
  });

  it("falls back to the checkout's libraries when an earlier preparation stopped before its manifest", () => {
    const checkout = checkoutWithNativeCache();
    const outcome = preparing(
      checkout,
      'prepare_previous_release_tree >/dev/null',
      'rm "$(previous_release_tree)/.cache/native-android-ready/manifest.json"',
      'echo "half built" >"$(previous_release_tree)/.cache/native-android-ready/jni/arm64-v8a/libcapllama_jni_v8.so"',
      'prepare_previous_release_tree',
    );
    const tree = preparedTreeOf(outcome);
    expect(outcome.status).toBe(0);
    expect(
      readFileSync(
        join(tree, '.cache/native-android-ready/jni/arm64-v8a/libcapllama_jni_v8.so'),
        'utf8',
      ),
    ).toBe('checkout library\n');
  });

  it("drops the checkout's libraries when they fail the previous release's check, so it rebuilds from empty", () => {
    const checkout = checkoutWithNativeCache();
    const ready = join(checkout.directory, '.cache/native-android-ready');
    writeFileSync(join(ready, 'manifest.json'), 'stale manifest\n');
    writeFileSync(join(ready, 'jni/arm64-v8a/libcapllama_jni_renamed.so'), 'unexpected library\n');
    const outcome = preparing(checkout, 'prepare_previous_release_tree');
    expect(outcome.status).toBe(0);
    expect(outcome.output).toContain("do not verify against the previous release's inputs");
    expect(existsSync(join(preparedTreeOf(outcome), '.cache/native-android-ready'))).toBe(false);
    expect(existsSync(join(ready, 'jni/arm64-v8a/libcapllama_jni_renamed.so'))).toBe(true);
  });

  it('carries nothing when the checkout has no verified libraries, so the previous release builds its own', () => {
    const checkout = checkoutWithNativeCache();
    rmSync(join(checkout.directory, '.cache/native-android-ready'), { recursive: true });
    const outcome = preparing(checkout, 'prepare_previous_release_tree');
    expect(outcome.status).toBe(0);
    expect(outcome.output).toContain('none to carry');
    expect(existsSync(join(preparedTreeOf(outcome), '.cache/native-android-ready'))).toBe(false);
  });
});

/** The previous release recorded by up, and a server answering the digest it runs. */
function recordedRelease(runningImage: string): string {
  return [
    'echo "' + previousImage + '" >"$previous_release_image_file"',
    'echo "' + headCommit + '" >"$previous_release_commit_file"',
    'echo "' + candidateImage + '" >"$release_candidate_file"',
    `server_image_digests() { echo "${runningImage}"; }`,
  ].join('\n');
}

const stubbedPhone = [
  'build_previous_release_android() { echo "CALL build previous android"; }',
  'phone_adb() { echo "ADB $*" >&2; [ "$1" = shell ] && echo "c0ffee  /data/app/base.apk"; return 0; }',
].join('\n');

/**
 * The previous release's prepared sources: with its own case lists, with the web and phone lists only (older
 * than the iOS lists), or older than every list.
 */
function preparedTree(
  caseList: 'own' | 'without-ios' | 'none',
  iosCaseTimeoutMs = 2820000,
): string {
  const webAndPhoneLists = [
    "export const webSeedCases = ['W90', 'W91'];",
    "export const phoneSeedCases = ['P90'];",
    "export const previousAppCases = ['P91'];",
  ];
  const iosLists = [
    "export const iosSeedCases = ['I90'];",
    "export const iosPreviousAppCases = ['I91'];",
  ];
  const listsByCaseList = {
    own: [...webAndPhoneLists, ...iosLists],
    'without-ios': webAndPhoneLists,
    none: [],
  } as const;
  const lists = listsByCaseList[caseList].join(' ');
  return [
    'prepare_previous_release_tree() {',
    '  mkdir -p "$(previous_release_tree)/node_modules" "$(previous_release_tree)/tests/acceptance/helpers"',
    `  echo "export const iosCaseTimeoutMs = ${String(iosCaseTimeoutMs)};" >"$(previous_release_tree)/tests/acceptance/helpers/ios-settings.ts"`,
    caseList === 'none'
      ? '  :'
      : `  echo "${lists}" >"$(previous_release_tree)/$upgrade_cases_module"`,
    '  echo "CALL prepare previous tree"',
    '}',
  ].join('\n');
}

// Each case list is read by a real tsx process, several per step.
const rehearsalStep = { timeout: 60000 };

describe('staging upgrade rehearsal: seeding through the previous release', rehearsalStep, () => {
  it("seeds with the previous release's own specs and case lists, keeping the accounts, then snapshots them", () => {
    const { run, runDirectory } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('own'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'echo 0ldc0mm1t >"$previous_android_skipped_file"',
        'echo 0ldc0mm1t >"$previous_ios_skipped_file"',
        'step_previous',
      ].join('\n'),
    );

    expect(existsSync(join(runDirectory, 'previous-android-skipped'))).toBe(false);
    expect(existsSync(join(runDirectory, 'previous-ios-skipped'))).toBe(false);
    expect(output).not.toContain('SKIPPED');
    const keptFile = join(runDirectory, 'upgrade-accounts.jsonl');
    const previousTree = `previous-release/${headCommit}`;
    expect(output).toContain(
      `CALL npm run test:acceptance -- --project=desktop --grep \\[(W90|W91)\\] KEEP=${keptFile} LABEL=previous-release-seed IN=`,
    );
    expect(output).toMatch(
      new RegExp(`CALL npm run test:acceptance -- .* IN=\\S*${previousTree}\\n`),
    );
    expect(output).toMatch(
      new RegExp(`CALL npx playwright install chromium IN=\\S*${previousTree}\\n`),
    );
    expect(output).not.toContain("the candidate's acceptance specs drive its apps");
    expect(output).toContain('CALL build previous android');
    expect(output).toMatch(
      /CALL npx tsx scripts\/build\/previous-release-android-install\.ts \S*previous-release\/[0-9a-f]{40}\/android\/app\/build/,
    );
    expect(output).toContain(
      `CALL npm run test:acceptance:phone -- --project=phone --grep \\[(P90)\\] KEEP=${keptFile} LABEL=previous-release-phone-seed`,
    );
    expect(output).toMatch(
      new RegExp(
        `CALL npm run test:acceptance:ios -- --project=ios --grep \\\\\\[\\(I90\\)\\\\\\] KEEP=${keptFile} LABEL=previous-release-ios-seed IN=\\S*${previousTree}\\n`,
      ),
    );
    expect(output.indexOf('test:acceptance:ios')).toBeLessThan(
      output.indexOf('snapshot-upgrade-seed'),
    );
    expect(output).toContain(
      `CALL tsx scripts/operations/staging/snapshot-upgrade-seed.ts --accounts ${keptFile} --refused-accounts fail`,
    );
    expect(output).not.toContain('seed-previous-release');
    expect(readFileSync(join(runDirectory, 'previous-app-sha256'), 'utf8').trim()).toBe('c0ffee');
    expect(status).toBe(0);
  });

  it("drives the previous release's own iOS specs with the candidate's iOS lists when its list has none", () => {
    const { run, runDirectory } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('without-ios'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain('--grep \\[(P90)\\]');
    expect(output).toContain("the candidate's iOS case list picks which of its own iOS specs run");
    expect(output).toMatch(
      new RegExp(
        `CALL npm run test:acceptance:ios -- --project=ios --grep \\\\\\[\\(I08\\|I09\\)\\\\\\] KEEP=\\S+ LABEL=previous-release-ios-seed IN=\\S*previous-release/${headCommit}\\n`,
      ),
    );
    expect(output).not.toContain('SKIPPED');
    expect(existsSync(join(runDirectory, 'previous-ios-skipped'))).toBe(false);
    expect(output).toContain('snapshot-upgrade-seed');
    expect(status).toBe(0);
  });

  /** A previous release whose iOS cases each allow one second and whose suite never ends. */
  function hangingIosRun(caseList: 'own' | 'without-ios'): string {
    return [
      recordedRelease(previousImage),
      stubbedPhone,
      preparedTree(caseList, 1000),
      'SPEELY_PHYSICAL_SERIAL=R5TEST',
      'previous_release_build_timeout_seconds=0',
      `eval "seeding_$(declare -f npm)"`,
      'npm() { case "$*" in *test:acceptance:ios*) sleep 30 ;; *) seeding_npm "$@" ;; esac; }',
      'step_previous',
    ].join('\n');
  }

  it("stops the previous release's iOS run past the build limit plus its cases' own timeouts, erases the simulator and seeds nothing more", () => {
    const { run } = rehearsal();
    const { status, output } = run(hangingIosRun('own'));
    expect(output).toContain(
      "timed out after 1s: the previous release's iOS previous-release-ios-seed run",
    );
    expect(output).toContain('CALL tsx scripts/device/ios/release-acceptance-simulator.ts');
    expect(output).not.toContain('snapshot-upgrade-seed');
    expect(status).toBe(1);
  });

  it('allows each listed iOS case its own timeout, counting the list that picked them', () => {
    const { run } = rehearsal();
    const { status, output } = run(hangingIosRun('without-ios'));
    expect(output).toContain(
      "timed out after 2s: the previous release's iOS previous-release-ios-seed run",
    );
    expect(status).toBe(1);
  });

  it('erases the simulator after a failing iOS run of the previous release, and fails', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('own'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        `eval "seeding_$(declare -f npm)"`,
        'npm() { case "$*" in *test:acceptance:ios*) return 1 ;; *) seeding_npm "$@" ;; esac; }',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain('CALL tsx scripts/device/ios/release-acceptance-simulator.ts');
    expect(output).not.toContain('snapshot-upgrade-seed');
    expect(status).toBe(1);
  });

  it('fails rather than skipping the iOS app when the case list cannot be read', () => {
    const { run, runDirectory } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('own'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        // Only the read of whether the list names iOS cases fails, as a broken tsx would.
        `eval "listing_$(declare -f npx)"`,
        `npx() { case "$*" in *"'iosSeedCases' in m"*) return 1 ;; *) listing_npx "$@" ;; esac; }`,
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain('could not read the previous release');
    expect(output).not.toContain('SKIPPED');
    expect(existsSync(join(runDirectory, 'previous-ios-skipped'))).toBe(false);
    expect(output).not.toContain('snapshot-upgrade-seed');
    expect(status).toBe(1);
  });

  it("falls back to the candidate's specs and lists for a release older than the case list, seeds one account through the API first, and says so", () => {
    const { run, runDirectory } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('none'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain(
      "the candidate's acceptance specs drive its apps; a failure in them may be a screen the candidate changed",
    );
    expect(output).toContain(
      `--grep \\[(W04|W05|W06|W08|W09|W10|W12|W14|W15|W16|W18|W20|W22|W25)\\] KEEP=`,
    );
    expect(output).toContain(`IN=${repositoryDirectory}\n`);
    const keptFile = join(runDirectory, 'upgrade-accounts.jsonl');
    const apiSeed = output.indexOf(
      `CALL tsx scripts/operations/staging/seed-previous-release.ts --accounts ${keptFile} --email-file ${join(runDirectory, 'previous-api-seed-email')}\n`,
    );
    expect(apiSeed).toBeGreaterThan(-1);
    expect(apiSeed).toBeLessThan(output.indexOf('CALL npm run test:acceptance'));
    expect(output).toContain(
      `CALL tsx scripts/operations/staging/snapshot-upgrade-seed.ts --accounts ${keptFile} --refused-accounts skip --required-email seed@example.com`,
    );
    expect(status).toBe(0);
  });

  it('fails before the snapshot when no account seeded through the API was recorded', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('none'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'run_tsx() { echo "CALL tsx $*"; }',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain('no account seeded through the API is recorded');
    expect(output).not.toContain('snapshot-upgrade-seed');
    expect(status).toBe(1);
  });

  it('fails before any seed case when a release older than the case list refuses the screen-free API seed', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('none'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'run_tsx() { echo "CALL tsx $*"; case "$1" in *seed-previous-release.ts) return 1 ;; esac; }',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain('the previous release refused the screen-free API seed');
    expect(output).not.toContain('CALL npm run test:acceptance');
    expect(output).not.toContain('snapshot-upgrade-seed');
    expect(status).toBe(1);
  });

  it('skips the Android app of a release older than the rehearsal, names the commit and the coverage lost, and records it', () => {
    const { run, runDirectory } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('none'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain('CALL npm run test:acceptance -- --project=desktop');
    expect(output).not.toContain('CALL build previous android');
    expect(output).not.toContain('previous-release-android-install');
    expect(output).not.toContain('test:acceptance:phone');
    expect(output).toContain(
      `previous: SKIPPED the previous release's Android app: ${headCommit} predates the upgrade rehearsal`,
    );
    expect(output).toContain('offline drafts');
    expect(output).toContain('the device key');
    expect(output).toContain('snapshot-upgrade-seed');
    expect(readFileSync(join(runDirectory, 'previous-android-skipped'), 'utf8').trim()).toBe(
      headCommit,
    );
    expect(output).not.toContain('test:acceptance:ios');
    expect(output).toContain(
      `previous: SKIPPED the previous release's iOS app: ${headCommit} predates the upgrade rehearsal (no tests/acceptance/upgrade-cases.ts)`,
    );
    expect(readFileSync(join(runDirectory, 'previous-ios-skipped'), 'utf8').trim()).toBe(
      headCommit,
    );
    expect(output).toMatch(
      /CALL npx tsx scripts\/build\/staging-test-phone-check\.ts IN=\S+\n[^]*previous: SKIPPED/,
    );
    expect(existsSync(join(runDirectory, 'previous-app-sha256'))).toBe(false);
    expect(status).toBe(0);
  });

  it("stops before the snapshot when the skipped app's phone holds a Speely app built for another server", () => {
    const { run, runDirectory } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('none'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'npx() { case "$*" in *staging-test-phone-check*) echo "REFUSED foreign app"; return 1 ;; playwright*) : ;; *) command npx "$@" ;; esac; }',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain('REFUSED foreign app');
    expect(output).not.toContain('SKIPPED');
    expect(output).not.toContain('snapshot-upgrade-seed');
    expect(existsSync(join(runDirectory, 'previous-android-skipped'))).toBe(false);
    expect(status).toBe(1);
  });

  it("judges a failing seed run by the candidate's specs, reports it and goes on to the snapshot", () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('none'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'seed_suite_status=1',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toMatch(
      /CALL tsx scripts\/operations\/staging\/check-previous-seed\.ts --suite acceptance-results --label previous-release-seed --cases W04 W05 W06 W08 W09 W10 W12 W14 W15 W16 W18 W20 W22 W25 --since \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ --suite-status 1\n/,
    );
    expect(output).not.toContain('acceptance-phone-results');
    expect(output).toContain('snapshot-upgrade-seed');
    expect(status).toBe(0);
  });

  it('stops before the snapshot when the seed check finds more than a changed screen', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('none'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'seed_suite_status=1',
        'run_tsx() { echo "CALL tsx $*"; case "$1" in *check-previous-seed.ts) return 1 ;; esac; }',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain('check-previous-seed.ts --suite acceptance-results');
    expect(output).not.toContain('test:acceptance:phone');
    expect(output).not.toContain('snapshot-upgrade-seed');
    expect(status).toBe(1);
  });

  it("fails on the previous release's own specs failing, with no seed check to excuse them", () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('own'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'seed_suite_status=1',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain('CALL npm run test:acceptance -- --project=desktop');
    expect(output).not.toContain('check-previous-seed');
    expect(output).not.toContain('snapshot-upgrade-seed');
    expect(status).toBe(1);
  });

  it('fails before the snapshot when no seed case kept an account to check after the switch', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('none'),
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'keep_no_account=1',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain('no seed case kept an account');
    expect(output).not.toContain('snapshot-upgrade-seed');
    expect(status).toBe(1);
  });

  it('refuses to seed once the server no longer runs the previous release', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [recordedRelease(candidateImage), preparedTree('own'), 'step_previous'].join('\n'),
    );
    expect(output).toContain('the server still runs the previous release');
    expect(output).not.toContain('CALL');
    expect(status).toBe(1);
  });

  it('fails without a named test phone before anything is seeded', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('own'),
        'unset SPEELY_PHYSICAL_SERIAL',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain('SPEELY_PHYSICAL_SERIAL names no test phone');
    expect(output).not.toContain('CALL');
    expect(status).toBe(1);
  });

  it('seeds through the web and the simulator only under --without-phone, and says the run is not a pass', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(previousImage),
        stubbedPhone,
        preparedTree('own'),
        'phone_cases=skipped',
        'step_previous',
      ].join('\n'),
    );
    expect(output).toContain('CALL npm run test:acceptance -- --project=desktop');
    expect(output).not.toContain('test:acceptance:phone');
    expect(output).not.toContain('CALL build previous android');
    expect(output).toContain('--project=ios --grep \\[(I90)\\]');
    expect(output).toContain('NOT an acceptance pass');
    expect(output).toContain('snapshot-upgrade-seed');
    expect(status).toBe(0);
  });
});

describe('staging upgrade rehearsal: the switch and after it', rehearsalStep, () => {
  const switching = [
    'copy_server_image() { echo "COPY $1"; }',
    'staging_ssh_script() { echo "PULL $* $(grep -c "docker pull" || true) OUTAGE=${planned_outage_started_at:-none}"; }',
    'staging_ssh() { echo "SSH $1 OUTAGE=${planned_outage_started_at:-none}"; }',
    'staging_health_answers() { return 0; }',
  ].join('\n');

  it('moves the release tag to the candidate and restarts the server inside a planned outage', () => {
    const { run, runDirectory } = rehearsal();
    const { status, output } = run(
      [recordedRelease(candidateImage), switching, 'step_switch'].join('\n'),
    );
    expect(output).toContain(`COPY ${candidateImage}`);
    expect(output).toContain('PULL 900 1 OUTAGE=none');
    expect(output).toMatch(/SSH sudo systemctl restart speely-server\.service OUTAGE=\S+Z/);
    expect(output.indexOf('COPY')).toBeLessThan(output.indexOf('PULL'));
    expect(output.indexOf('PULL')).toBeLessThan(output.indexOf('SSH'));
    expect(readFileSync(join(runDirectory, 'planned-outages'), 'utf8')).toMatch(/^\S+Z \S+Z\n$/);
    expect(status).toBe(0);
  });

  it('fails the switch when the server still runs the previous release after the restart', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [recordedRelease(previousImage), switching, 'step_switch'].join('\n'),
    );
    expect(output).toContain('the server runs the release candidate after the switch');
    expect(status).toBe(1);
  });

  it('checks the seeded data, then runs the previous app on the phone against the candidate', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(candidateImage),
        stubbedPhone,
        preparedTree('own'),
        'prepare_previous_release_tree >/dev/null',
        'echo c0ffee >"$previous_app_sha256_file"',
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'step_upgraded',
      ].join('\n'),
    );
    expect(output).toContain('CALL tsx scripts/operations/staging/verify-upgrade-seed.ts');
    expect(output).toContain(
      'CALL npm run test:acceptance:phone -- --project=phone --grep \\[(P91)\\] KEEP= LABEL=previous-app',
    );
    expect(output).toMatch(
      new RegExp(
        `CALL npm run test:acceptance:ios -- --project=ios --grep \\\\\\[\\(I91\\)\\\\\\] KEEP= LABEL=previous-ios-app IN=\\S*previous-release/${headCommit}\\n`,
      ),
    );
    expect(output.indexOf('verify-upgrade-seed')).toBeLessThan(output.indexOf('CALL npm'));
    expect(output.indexOf('test:acceptance:phone')).toBeLessThan(
      output.indexOf('test:acceptance:ios'),
    );
    expect(output).toContain(
      "upgraded: the previous release's iOS app works against the candidate",
    );
    expect(status).toBe(0);
  });

  it("runs the previous iOS app against the candidate under --without-phone, which skips only the phone's", () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(candidateImage),
        preparedTree('own'),
        'prepare_previous_release_tree >/dev/null',
        'phone_cases=skipped',
        'step_upgraded',
      ].join('\n'),
    );
    expect(output).toContain("the previous app's cases skipped by --without-phone");
    expect(output).not.toContain('test:acceptance:phone');
    expect(output).toContain('--project=ios --grep \\[(I91)\\] KEEP= LABEL=previous-ios-app');
    expect(status).toBe(0);
  });

  it("runs the previous iOS app with the candidate's iOS list when the previous release's list has none", () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(candidateImage),
        stubbedPhone,
        preparedTree('without-ios'),
        'prepare_previous_release_tree >/dev/null',
        'echo c0ffee >"$previous_app_sha256_file"',
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'step_upgraded',
      ].join('\n'),
    );
    expect(output).toContain('--grep \\[(P91)\\] KEEP= LABEL=previous-app');
    expect(output).toMatch(
      new RegExp(
        `CALL npm run test:acceptance:ios -- --project=ios --grep \\\\\\[\\(I01\\)\\\\\\] KEEP= LABEL=previous-ios-app IN=\\S*previous-release/${headCommit}\\n`,
      ),
    );
    expect(status).toBe(0);
  });

  it("checks the seeded data and says the previous apps' cases did not run when the previous step skipped them", () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(candidateImage),
        stubbedPhone,
        'unset SPEELY_PHYSICAL_SERIAL',
        `echo ${headCommit} >"$previous_android_skipped_file"`,
        `echo ${headCommit} >"$previous_ios_skipped_file"`,
        'step_upgraded',
      ].join('\n'),
    );
    expect(output).toContain('CALL tsx scripts/operations/staging/verify-upgrade-seed.ts');
    expect(output).toContain(
      `upgraded: the seeded data is intact; the previous app's cases did NOT run: ${headCommit}'s Android app was skipped`,
    );
    expect(output).toContain(
      `upgraded: the previous iOS app's cases did NOT run: ${headCommit}'s iOS app was skipped`,
    );
    expect(output).not.toContain('CALL npm');
    expect(output).not.toContain('ADB');
    expect(status).toBe(0);
  });

  it('still fails when the seeded data does not survive, with the Android app skipped', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(candidateImage),
        `echo ${headCommit} >"$previous_android_skipped_file"`,
        'run_tsx() { echo "CALL tsx $*"; return 1; }',
        'step_upgraded',
      ].join('\n'),
    );
    expect(output).toContain('verify-upgrade-seed.ts');
    expect(output).not.toContain('did NOT run');
    expect(status).toBe(1);
  });

  it('runs the previous app cases when the skip record names another previous release', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(candidateImage),
        stubbedPhone,
        preparedTree('own'),
        'prepare_previous_release_tree >/dev/null',
        'echo c0ffee >"$previous_app_sha256_file"',
        'echo 0ldc0mm1t >"$previous_android_skipped_file"',
        'echo 0ldc0mm1t >"$previous_ios_skipped_file"',
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'step_upgraded',
      ].join('\n'),
    );
    expect(output).not.toContain('did NOT run');
    expect(output).toContain('--grep \\[(P91)\\] KEEP= LABEL=previous-app');
    expect(output).toContain('--grep \\[(I91)\\] KEEP= LABEL=previous-ios-app');
    expect(status).toBe(0);
  });

  it('refuses to run the previous app cases once the phone holds another build', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [
        recordedRelease(candidateImage),
        stubbedPhone,
        'echo 0ther >"$previous_app_sha256_file"',
        'SPEELY_PHYSICAL_SERIAL=R5TEST',
        'step_upgraded',
      ].join('\n'),
    );
    expect(output).toContain("the test phone no longer holds the previous release's app");
    expect(output).not.toContain('CALL npm');
    expect(status).toBe(1);
  });
});

describe('staging upgrade rehearsal: a rerun of up after the switch', () => {
  const resetting = [
    'begin_planned_outage() { :; }',
    'end_planned_outage() { :; }',
    'staging_output() { echo "$1"; }',
    'gcloud() { echo "GCLOUD $*"; }',
    'staging_health_answers() { return 0; }',
    // Each boot id read is a new one: the call runs in a subshell, so its count lives in a file.
    'staging_ssh() { echo x >>"$run_directory/boot-ids"; echo "boot-$(wc -l <"$run_directory/boot-ids")"; }',
  ].join('\n');

  /** An app VM terraform names and gcloud lists: it exists, so up asks it what it runs. */
  const existingVm = [
    'staging_output() { echo speely-staging-app; }',
    'gcloud() { echo "GCLOUD $*" >&2; echo speely-staging-app; }',
  ].join('\n');

  function refusal(setup: string): ShellOutcome {
    return rehearsal().run([setup, 'refuse_up_after_switch', 'echo "UP CONTINUED"'].join('\n'));
  }

  it('refuses up once the app VM runs the recorded candidate, before the release tag moves', () => {
    const { status, output } = refusal([recordedRelease(candidateImage), existingVm].join('\n'));
    expect(output).toContain('the app VM already runs the recorded release candidate');
    expect(output).toContain('resume with check --from previous');
    expect(output).not.toContain('UP CONTINUED');
    expect(status).toBe(1);
  });

  it('stops up when the app VM exists but does not answer, since it may run the candidate', () => {
    const { status, output } = refusal(
      [
        recordedRelease(candidateImage),
        existingVm,
        'server_image_digests() { echo "ERROR: (gcloud.compute.start-iap-tunnel) 4033" >&2; return 1; }',
      ].join('\n'),
    );
    expect(output).toContain('could not ask the app VM speely-staging-app which release it runs');
    expect(output).toContain('4033');
    expect(output).not.toContain('UP CONTINUED');
    expect(status).toBe(1);
  });

  it('stops up when gcloud cannot list the instances, since the app VM may run the candidate', () => {
    const { status, output } = refusal(
      [
        recordedRelease(candidateImage),
        'staging_output() { echo speely-staging-app; }',
        'gcloud() { echo "ERROR: (gcloud.compute.instances.list) reauthentication required" >&2; return 1; }',
      ].join('\n'),
    );
    expect(output).toContain("could not list staging's instances");
    expect(output).toContain('reauthentication required');
    expect(output).not.toContain('UP CONTINUED');
    expect(status).toBe(1);
  });

  it('lets up go on before the switch, with no recorded candidate, no app VM, or the candidate as the previous release', () => {
    const otherPathToPrevious = `europe-docker.pkg.dev/elsewhere/server@${previousDigest}`;
    for (const setup of [
      [recordedRelease(previousImage), existingVm].join('\n'),
      [recordedRelease(candidateImage), existingVm, 'rm "$release_candidate_file"'].join('\n'),
      [recordedRelease(candidateImage), 'staging_output() { return 1; }'].join('\n'),
      [
        recordedRelease(candidateImage),
        'staging_output() { echo speely-staging-app; }',
        'gcloud() { :; }',
      ].join('\n'),
      [
        recordedRelease(previousImage),
        existingVm,
        `echo "${otherPathToPrevious}" >"$release_candidate_file"`,
      ].join('\n'),
    ]) {
      const { status, output } = refusal(setup);
      expect(output).toContain('UP CONTINUED');
      expect(status).toBe(0);
    }
  });

  it('fails the reboot when the restarted server no longer runs the recorded candidate', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [recordedRelease(previousImage), resetting, 'step_reboot'].join('\n'),
    );
    expect(output).toContain(
      'reboot: the server runs the recorded release candidate, or the checks',
    );
    expect(output).not.toContain('CALL tsx');
    expect(status).toBe(1);
  });

  it('passes the reboot on the recorded candidate', () => {
    const { run } = rehearsal();
    const { status, output } = run(
      [recordedRelease(candidateImage), resetting, 'step_reboot'].join('\n'),
    );
    expect(output).toContain('CALL tsx scripts/operations/staging/verify-staging-ledger.ts');
    expect(status).toBe(0);
  });
});

describe('staging upgrade rehearsal: every restart after the switch checks the candidate', () => {
  const restarting = [
    'begin_planned_outage() { :; }',
    'end_planned_outage() { :; }',
    'staging_health_answers() { return 0; }',
    'staging_ssh() { echo "SSH $1"; }',
    'staging_value() { echo asia-northeast3; }',
    'started_at_file="$run_directory/started-at"',
    'echo 2026-10-24T00:00:00Z >"$started_at_file"',
  ].join('\n');
  const cuttingOver = [
    'current_ledger_database() { echo sqlite; }',
    'run_backup_and_expect_upload() { echo "CALL backup"; }',
    'copy_ledger_to_postgres() { :; }',
    'apply_postgres_switch() { :; }',
    'reboot_app_vm() { echo "CALL reboot"; }',
  ].join('\n');

  it('fails up before the release tag moves when the app VM runs the recorded candidate', () => {
    const { status, output } = rehearsal().run(
      [
        recordedRelease(candidateImage),
        'check_up_inputs() { :; }',
        'use_gcloud_credentials() { :; }',
        'prepare_staging_run() { :; }',
        'resolve_previous_release() { echo "CALL resolve previous release"; }',
        'staging_output() { echo speely-staging-app; }',
        'gcloud() { echo "GCLOUD $*" >&2; echo speely-staging-app; }',
        'docker() { echo "DOCKER $*"; }',
        'copy_server_image() { echo "CALL copy $1"; }',
        'begin_planned_outage() { echo "CALL outage"; }',
        `step_up ${candidateImage}`,
      ].join('\n'),
    );
    expect(output).toContain('CALL resolve previous release');
    expect(output).toContain('the app VM already runs the recorded release candidate');
    expect(output).not.toMatch(/CALL copy|imagetools create|CALL outage/);
    expect(status).toBe(1);
  });

  it('fails logs before reading them when the restarted server no longer runs the candidate', () => {
    const { status, output } = rehearsal().run(
      [recordedRelease(previousImage), restarting, 'step_logs'].join('\n'),
    );
    expect(output).toContain('SSH sudo systemctl restart speely-server.service');
    expect(output).toContain('logs: the server runs the recorded release candidate, or the checks');
    expect(output).not.toContain('check-staging-logs');
    expect(status).toBe(1);
  });

  it("names the previous release's commit and the candidate's to the logs check, so the old server's log.rejected records are listed apart", () => {
    const candidateCommit = 'd'.repeat(40);
    const { status, output } = rehearsal().run(
      [
        recordedRelease(candidateImage),
        restarting,
        `release_commit_of() { echo ${candidateCommit}; }`,
        'step_logs',
      ].join('\n'),
    );
    expect(output).toMatch(
      new RegExp(
        `CALL tsx scripts/operations/staging/check-staging-logs\\.ts .* --previous-release ${headCommit} --candidate-release ${candidateCommit}\n`,
      ),
    );
    expect(status).toBe(0);
  });

  it("names no previous release to the logs check for a candidate built from the previous release's commit", () => {
    const { status, output } = rehearsal().run(
      [
        recordedRelease(candidateImage),
        restarting,
        `release_commit_of() { echo ${headCommit}; }`,
        'step_logs',
      ].join('\n'),
    );
    expect(output).toContain('CALL tsx scripts/operations/staging/check-staging-logs.ts');
    expect(output).not.toContain('--previous-release');
    expect(status).toBe(0);
  });

  it('reads the logs once the restarted server runs the candidate', () => {
    const { status, output } = rehearsal().run(
      [
        recordedRelease(candidateImage),
        restarting,
        `release_commit_of() { echo ${'d'.repeat(40)}; }`,
        'step_logs',
      ].join('\n'),
    );
    expect(output).toContain('CALL tsx scripts/operations/staging/check-staging-logs.ts');
    expect(status).toBe(0);
  });

  it('fails cutover before verifying the ledger when the rebooted server no longer runs the candidate', () => {
    const { status, output } = rehearsal().run(
      [recordedRelease(previousImage), restarting, cuttingOver, 'step_cutover'].join('\n'),
    );
    expect(output).toContain('CALL reboot');
    expect(output).toContain(
      'cutover: the server runs the recorded release candidate, or the checks',
    );
    expect(output).not.toContain('verify-staging-ledger');
    expect(status).toBe(1);
  });

  it('fails a restart check that has no recorded candidate to compare with', () => {
    for (const unrecorded of ['rm "$release_candidate_file"', ': >"$release_candidate_file"']) {
      const { status, output } = rehearsal().run(
        [
          recordedRelease(candidateImage),
          unrecorded,
          'expect_release_candidate_after_restart reboot',
        ].join('\n'),
      );
      expect(output).toContain('reboot: no release candidate recorded');
      expect(status).toBe(1);
    }
  });
});

describe("staging upgrade rehearsal: tracing the previous release's cases", () => {
  const rebuiltCandidateImage = `asia-northeast3-docker.pkg.dev/speely/speely/server@sha256:${'c'.repeat(64)}`;
  const candidateCommit = 'd'.repeat(40);

  /** The candidate's commit as its image records it: a rebuild of the previous release's commit records that one. */
  const candidateCommits = [
    'release_commit_of() {',
    `  case "$1" in ${candidateImage}) echo ${candidateCommit} ;; *) echo ${headCommit} ;; esac`,
    '}',
  ].join('\n');

  const tracing = (candidate: string) =>
    [
      recordedRelease(previousImage),
      candidateCommits,
      `echo "${candidate}" >"$release_candidate_file"`,
      'started_at_file="$run_directory/started-at"',
      'echo 2026-10-27T12:47:12Z >"$started_at_file"',
      'production_project_id=speely',
      'trace_acceptance_cases required',
    ].join('\n');

  it("names the previous release's commit and the candidate's to the tracer, so the old server's missing checkpoints are listed apart", () => {
    const { run } = rehearsal();
    const { status, output } = run(tracing(candidateImage));
    expect(output).toContain(
      `CALL tsx scripts/operations/staging/acceptance-test-logs.ts --since 2026-10-27T12:47:12Z --production-project speely --results required --previous-release ${headCommit} --candidate-release ${candidateCommit}\n`,
    );
    expect(status).toBe(0);
  });

  it("names none for a candidate rebuilt from the previous release's commit, whose every gap is its own", () => {
    const { run } = rehearsal();
    const { status, output } = run(tracing(rebuiltCandidateImage));
    expect(output).toContain('--results required\n');
    expect(output).not.toContain('--previous-release');
    expect(status).toBe(0);
  });

  it('names none when staging came up on the candidate itself', () => {
    const { run } = rehearsal();
    const { status, output } = run(tracing(previousImage));
    expect(output).toContain('--results required\n');
    expect(output).not.toContain('--previous-release');
    expect(status).toBe(0);
  });
});

describe('staging upgrade rehearsal: bounded builds', () => {
  it('stops a command past its timeout, with the processes it started, and fails naming it', () => {
    const { run } = rehearsal();
    const started = Date.now();
    const { status, output } = run(
      'run_within 1 "a slow build" bash -c "sleep 30; echo finished"\necho "not reached"',
    );
    expect(output).toContain('timed out after 1s: a slow build');
    expect(output).not.toContain('finished');
    expect(output).not.toContain('not reached');
    expect(Date.now() - started).toBeLessThan(15000);
    expect(status).toBe(1);
  });

  it("passes a command's own failure through", () => {
    const { run } = rehearsal();
    const { status } = run('run_within 30 "a failing build" false');
    expect(status).toBe(1);
  });
});

describe('staging upgrade rehearsal: the image copy', () => {
  const stagingImage = 'asia-northeast3-docker.pkg.dev/speely-staging/speely/server';

  function copyingInto(registryDigest: string): string {
    return [
      `gcloud() { echo "GCLOUD $*" >&2; [ "$1" = artifacts ] && echo ${registryDigest}; return 0; }`,
      'docker() { echo "DOCKER $*" >&2; }',
      `staging_value() { case "$1" in local.release_tag) echo production ;; local.server_image) echo ${stagingImage} ;; esac; }`,
      `copy_server_image ${previousImage}`,
    ].join('\n');
  }

  it('copies the manifest as it is, never wrapped in a new index', () => {
    const { run } = rehearsal();
    const { status, output } = run(copyingInto(previousDigest));
    expect(output).toContain(
      `DOCKER buildx imagetools create --prefer-index=false --tag ${stagingImage}:production ${previousImage}`,
    );
    expect(output).toContain(`${stagingImage}:production is ${previousImage}`);
    expect(status).toBe(0);
  });

  it('refuses a copy whose digest is not the source digest', () => {
    const { run } = rehearsal();
    const { status, output } = run(copyingInto(candidateDigest));
    expect(output).toContain(
      `the copy in staging has digest ${candidateDigest}, not the source's ${previousDigest}`,
    );
    expect(output).not.toContain(`${stagingImage}:production is`);
    expect(status).not.toBe(0);
  });
});
