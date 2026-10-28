import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Runs scripts/build/previous-release-android-install.ts against a fake adb that records every call, with an
// installed APK built for staging or for another server.

const repositoryDirectory = resolve(__dirname, '../..');
const stagingOrigin = 'https://staging.speely.app';
const installTimeoutMs = 60000;

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** An APK holding just what the origin check reads: the Capacitor config and the web bundle. */
function installedApk(root: string, builtOrigin: string): string {
  const contents = join(root, 'apk');
  mkdirSync(join(contents, 'assets/public'), { recursive: true });
  writeFileSync(
    join(contents, 'assets/capacitor.config.json'),
    JSON.stringify({ plugins: { NativeModelFiles: { apiOrigin: builtOrigin } } }),
  );
  writeFileSync(join(contents, 'assets/public/index.js'), `const api = "${builtOrigin}";`);
  const apk = join(root, 'installed.apk');
  execFileSync('zip', ['-qr', apk, 'assets'], { cwd: contents });
  return apk;
}

function fakeAdb(
  root: string,
  installed: string | undefined,
): { path: string; calls: () => string } {
  const log = join(root, 'adb-calls');
  const path = join(root, 'adb');
  writeFileSync(
    path,
    [
      '#!/bin/bash',
      `echo "$*" >>"${log}"`,
      'case "$*" in',
      '  devices) printf "List of devices attached\\nR5TEST\\tdevice\\n" ;;',
      '  *"getprop ro.hardware"*) echo qcom ;;',
      installed
        ? '  *"pm list packages"*) echo package:app.speely.diary ;;'
        : '  *"pm list packages"*) : ;;',
      '  *"pm path"*) echo package:/data/app/app.speely.diary/base.apk ;;',
      installed ? `  *" pull "*) cp "${installed}" "\${@: -1}" ;;` : '',
      'esac',
    ].join('\n'),
    { mode: 0o755 },
  );
  return {
    path,
    calls: () => {
      try {
        return readFileSync(log, 'utf8');
      } catch {
        // adb was never called.
        return '';
      }
    },
  };
}

function runOnPhone(
  script: string,
  installedOrigin: string | undefined,
): {
  status: number | null;
  output: string;
  calls: string;
} {
  const root = mkdtempSync(join(tmpdir(), 'speely-previous-install-'));
  temporaryRoots.push(root);
  const adb = fakeAdb(root, installedOrigin ? installedApk(root, installedOrigin) : undefined);
  const outcome = spawnSync('npx', ['tsx', script, join(root, 'previous.apk')], {
    cwd: repositoryDirectory,
    encoding: 'utf8',
    timeout: installTimeoutMs,
    env: {
      ...process.env,
      SPEELY_ADB: adb.path,
      SPEELY_PHYSICAL_SERIAL: 'R5TEST',
      SPEELY_ACCEPTANCE_BASE_URL: stagingOrigin,
    },
  });
  return { status: outcome.status, output: outcome.stdout + outcome.stderr, calls: adb.calls() };
}

function install(installedOrigin: string | undefined): ReturnType<typeof runOnPhone> {
  return runOnPhone('scripts/build/previous-release-android-install.ts', installedOrigin);
}

function checkPhone(installedOrigin: string | undefined): ReturnType<typeof runOnPhone> {
  return runOnPhone('scripts/build/staging-test-phone-check.ts', installedOrigin);
}

describe("checking the test phone's app when no previous app is installed", () => {
  it(
    'refuses a phone whose app is built for another server, changing nothing',
    () => {
      const { status, output, calls } = checkPhone('https://beta.example.test');
      expect(output).toContain('The staging phone step installs the candidate over');
      expect(calls).not.toContain('uninstall');
      expect(calls).not.toContain(' install ');
      expect(status).not.toBe(0);
    },
    installTimeoutMs,
  );

  it(
    'admits a phone whose app is built for staging, or that has none, changing nothing',
    () => {
      for (const installedOrigin of [stagingOrigin, undefined]) {
        const { status, calls } = checkPhone(installedOrigin);
        expect(calls).toContain('-s R5TEST shell pm list packages app.speely.diary');
        expect(calls).not.toContain('uninstall');
        expect(calls).not.toContain(' install ');
        expect(status).toBe(0);
      }
    },
    installTimeoutMs,
  );
});

describe('installing the previous release on the test phone', () => {
  it(
    'refuses, before removing anything, a phone whose app is built for another server',
    () => {
      const { status, output, calls } = install('https://beta.example.test');
      expect(output).toContain('The upgrade rehearsal replaces only a Speely app built for');
      expect(calls).not.toContain('uninstall');
      expect(calls).not.toContain(' install ');
      expect(status).not.toBe(0);
    },
    installTimeoutMs,
  );

  it(
    "replaces an app built for staging with the previous release's",
    () => {
      const { status, calls } = install(stagingOrigin);
      expect(calls).toContain('-s R5TEST uninstall app.speely.diary');
      expect(calls).toMatch(/-s R5TEST install \S+previous\.apk/);
      expect(status).toBe(0);
    },
    installTimeoutMs,
  );

  it(
    'installs on a phone without the app, with nothing to remove',
    () => {
      const { status, calls } = install(undefined);
      expect(calls).not.toContain('uninstall');
      expect(calls).toMatch(/-s R5TEST install \S+previous\.apk/);
      expect(status).toBe(0);
    },
    installTimeoutMs,
  );
});
