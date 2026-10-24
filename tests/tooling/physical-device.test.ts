import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  assertCaptureIdle,
  assertPhysicalHardware,
  isCaptureEnabled,
  isEmulatorHardware,
  physicalDeviceSerial,
  redirectApi,
  reverseTarget,
  screenDisplayId,
  type RunAdb,
} from '../../scripts/device/android/physical-device';
import {
  assertInstalledAppTargets,
  baseApkPath,
  judgeInstalledOrigin,
  readInstalledBuildEvidence,
} from '../../scripts/device/android/installed-app-origin';
import { acceptanceBuildInstructions } from '../../scripts/build/acceptance-android-build';
import {
  appApiOrigin,
  deviceRunFilePath,
  deviceRunId,
  deviceServerLogPaths,
  deviceServerPort,
  deviceSuitePorts,
  isDeviceLedgerPath,
  isolatedServerPort,
} from '../device/helpers/device-settings';
import { capturedMail } from '../device/helpers/mail-outbox';

const devices =
  'List of devices attached\nR3CX20RKAED\tdevice\nemulator-5556\tdevice\nR5ABC\tunauthorized\n';

it('picks the single authorized physical phone and never an emulator', () => {
  expect(physicalDeviceSerial(devices)).toBe('R3CX20RKAED');
  expect(() => physicalDeviceSerial('List of devices attached\nemulator-5556\tdevice\n')).toThrow(
    'found 0',
  );
  expect(() => physicalDeviceSerial(devices, 'emulator-5556')).toThrow('not attached');
  expect(() => physicalDeviceSerial(devices, 'R5ABC')).toThrow('not attached');
});

it('requires a serial when several phones are attached', () => {
  const two = 'List of devices attached\nR3CX20RKAED\tdevice\nR9OTHER\tdevice\n';
  expect(() => physicalDeviceSerial(two)).toThrow('found 2');
  expect(physicalDeviceSerial(two, 'R9OTHER')).toBe('R9OTHER');
});

it('treats only an enabled capture setting as active', () => {
  expect(isCaptureEnabled('<map>\n    <boolean name="enabled" value="true" />\n</map>')).toBe(true);
  expect(
    isCaptureEnabled(
      '<map>\n    <boolean name="enabled" value="false" />\n    <boolean name="autoRead" value="true" />\n</map>',
    ),
  ).toBe(false);
});

it('refuses to run while capture is on, and when the settings cannot be read', async () => {
  const enabled = vi.fn(async () => ({
    stdout: '<map><boolean name="enabled" value="true" /></map>',
  }));
  await expect(assertCaptureIdle(enabled)).rejects.toThrow('capture is on');

  const missing = vi.fn(async () => {
    throw Object.assign(new Error('exit 1'), {
      stdout: '',
      stderr: 'cat: shared_prefs/speely_capture_config.xml: No such file or directory\n',
    });
  });
  await expect(assertCaptureIdle(missing)).resolves.toBeUndefined();

  const notDebuggable = vi.fn(async () => {
    throw Object.assign(new Error('exit 1'), {
      stdout: 'run-as: package not debuggable: app.speely.diary\n',
    });
  });
  await expect(assertCaptureIdle(notDebuggable)).rejects.toThrow('debuggable');
});

it('refuses a device that reports emulator hardware whatever its serial', async () => {
  expect(isEmulatorHardware('ranchu\n')).toBe(true);
  expect(isEmulatorHardware('qcom\n')).toBe(false);
  await expect(assertPhysicalHardware(async () => ({ stdout: 'vbox86\n' }))).rejects.toThrow(
    'emulator hardware',
  );
  await expect(assertPhysicalHardware(async () => ({ stdout: 'qcom\n' }))).resolves.toBeUndefined();
});

it('reads the host side of an existing reverse mapping', () => {
  expect(reverseTarget('UsbFfs tcp:4183 tcp:4183\nUsbFfs tcp:9000 tcp:9001\n', 4183)).toBe(
    'tcp:4183',
  );
  expect(reverseTarget('', 4183)).toBeUndefined();
});

/** An adb stand-in whose `reverse --list` prints the given mappings, recording every call. */
function fakeAdb(reverseList: string) {
  const calls: string[][] = [];
  const run = vi.fn(async (...args: string[]) => {
    calls.push(args);
    return { stdout: args[1] === '--list' ? reverseList : '' };
  });
  return { calls, run };
}

it('restores the previous mapping after redirecting the API port', async () => {
  const { calls, run } = fakeAdb('UsbFfs tcp:4183 tcp:4183\n');
  const redirect = await redirectApi(run, { devicePort: 4183, serverPort: 8791 });
  expect(calls.at(-1)).toEqual(['reverse', 'tcp:4183', 'tcp:8791']);

  await redirect.restore();
  expect(calls.at(-1)).toEqual(['reverse', 'tcp:4183', 'tcp:4183']);
});

it('restores the live port rather than a mapping left by a killed run', async () => {
  const { calls, run } = fakeAdb('UsbFfs tcp:4183 tcp:8791\n');
  await (await redirectApi(run, { devicePort: 4183, serverPort: 8791 })).restore();
  expect(calls.at(-1)).toEqual(['reverse', 'tcp:4183', 'tcp:4183']);
});

it("restores the live port when a killed run left the app on any of the suite's ports", async () => {
  for (const leftover of deviceSuitePorts) {
    const { calls, run } = fakeAdb(`UsbFfs tcp:4183 tcp:${leftover}\n`);
    await (
      await redirectApi(run, {
        devicePort: 4183,
        serverPort: deviceServerPort,
        leftoverPorts: deviceSuitePorts,
      })
    ).restore();
    expect(calls.at(-1)).toEqual(['reverse', 'tcp:4183', 'tcp:4183']);
  }
});

it('restores the suite server after a spec re-points the app inside a run', async () => {
  const { calls, run } = fakeAdb(`UsbFfs tcp:4183 tcp:${deviceServerPort}\n`);
  await (await redirectApi(run, { devicePort: 4183, serverPort: isolatedServerPort })).restore();
  expect(calls.at(-1)).toEqual(['reverse', 'tcp:4183', `tcp:${deviceServerPort}`]);
});

it("returns a redirect inside a run to the run's server even when a killed run left the app on that redirect's port", async () => {
  const { calls, run } = fakeAdb(`UsbFfs tcp:4183 tcp:${isolatedServerPort}\n`);
  await (
    await redirectApi(run, {
      devicePort: 4183,
      serverPort: isolatedServerPort,
      restorePort: deviceServerPort,
    })
  ).restore();
  expect(calls.at(-1)).toEqual(['reverse', 'tcp:4183', `tcp:${deviceServerPort}`]);
});

it('removes the mapping it added when none existed before', async () => {
  const { calls, run } = fakeAdb('');
  await (await redirectApi(run, { devicePort: 4183, serverPort: 8791 })).restore();
  expect(calls.at(-1)).toEqual(['reverse', '--remove', 'tcp:4183']);
});

it('accepts only a run ledger in the device test directory, never a real ledger', () => {
  expect(isDeviceLedgerPath('.cache/device-e2e/device-1760000000000.sqlite')).toBe(true);
  expect(isDeviceLedgerPath('./.cache/device-e2e/device-5.sqlite')).toBe(true);
  expect(isDeviceLedgerPath('.cache/physical-beta.sqlite')).toBe(false);
  expect(isDeviceLedgerPath('.data/local-beta.sqlite')).toBe(false);
  expect(isDeviceLedgerPath('.cache/device-e2e/../physical-beta.sqlite')).toBe(false);
  expect(isDeviceLedgerPath('.cache/other/device-5.sqlite')).toBe(false);
});

it('ties derived device files to their run so teardown erases them and only them', () => {
  const ledger = '.cache/device-e2e/device-1760000000000.sqlite';
  expect(deviceRunFilePath(ledger, 'statements')).toBe(
    '.cache/device-e2e/device-1760000000000-statements.sqlite',
  );
  expect(deviceRunFilePath(ledger, 'mail')).toBe(
    '.cache/device-e2e/device-1760000000000-mail.jsonl',
  );
  expect(deviceRunFilePath(ledger, 'backup')).toBe(
    '.cache/device-e2e/device-1760000000000-backup.speely',
  );
  expect(deviceRunFilePath(ledger, 'restored')).toBe(
    '.cache/device-e2e/device-1760000000000-restored.sqlite',
  );
  expect(deviceServerLogPaths(ledger)).toEqual([
    '.cache/device-e2e/device-1760000000000-server.jsonl',
    '.cache/device-e2e/device-1760000000000-isolated.jsonl',
  ]);
  for (const name of [
    'device-1760000000000-server.jsonl',
    'device-1760000000000-isolated.jsonl',
    'device-1760000000000.sqlite',
    'device-1760000000000.sqlite-wal',
    'device-1760000000000-restored.sqlite-shm',
    'device-1760000000000-mail.jsonl',
    'device-1760000000000-backup.speely',
  ])
    expect(deviceRunId(name)).toBe('1760000000000');
  for (const name of ['physical-beta.sqlite', 'device-x.sqlite', 'device-1-mail.json', 'notes.txt'])
    expect(deviceRunId(name)).toBeUndefined();
});

it('reads the account link out of a Resend request body', () => {
  const token = 'a'.repeat(64);
  const body = (text: string) =>
    JSON.stringify({
      from: 'sender@example.test',
      to: ['someone@example.com'],
      subject: '제목',
      text,
    });
  expect(capturedMail(body(`링크\nhttps://speely.example.test/#recover=${token}\n`))).toEqual({
    kind: 'recover',
    to: 'someone@example.com',
    token,
  });
  expect(capturedMail(body('링크 없음'))).toBeUndefined();
});

const suiteOrigin = appApiOrigin(4183);

function installedFiles(apiOrigin: string, webBundleScripts: string) {
  return {
    capacitorConfigJson: JSON.stringify({
      appId: 'app.speely.diary',
      plugins: { NativeModelFiles: { apiOrigin } },
    }),
    webBundleScripts,
  };
}

it('accepts an installed app built for the suite origin', () => {
  const files = installedFiles(suiteOrigin, 'let n=`http://127.0.0.1:4183`,u=new URL(n);');
  expect(judgeInstalledOrigin(files, 'http://127.0.0.1:4183')).toEqual({ type: 'suite' });
});

it('refuses an installed production build', () => {
  const files = installedFiles('https://speely.app', 'let n=`https://speely.app`,u=new URL(n);');
  expect(judgeInstalledOrigin(files, suiteOrigin)).toEqual({
    type: 'other',
    builtOrigin: 'https://speely.app',
  });
});

it('refuses a build for another loopback port', () => {
  const files = installedFiles('http://127.0.0.1:41830', 'let n="http://127.0.0.1:41830";');
  expect(judgeInstalledOrigin(files, suiteOrigin).type).toBe('other');
});

it('refuses an installed app whose origin it cannot read', () => {
  const unknown = (capacitorConfigJson: string, webBundleScripts = '') =>
    judgeInstalledOrigin({ capacitorConfigJson, webBundleScripts }, suiteOrigin).type;

  expect(unknown('not json')).toBe('unknown');
  expect(unknown(JSON.stringify({ appId: 'app.speely.diary', plugins: {} }))).toBe('unknown');
  expect(unknown(JSON.stringify({ plugins: { NativeModelFiles: { apiOrigin: 4183 } } }))).toBe(
    'unknown',
  );
});

it('refuses a config naming the suite origin when the web bundle does not', () => {
  const patched = installedFiles(suiteOrigin, 'let n=`https://speely.app`,u=new URL(n);');
  expect(judgeInstalledOrigin(patched, suiteOrigin)).toEqual({
    type: 'unknown',
    reason: `its web bundle does not name ${suiteOrigin}`,
  });

  const longerPort = installedFiles(suiteOrigin, 'let n=`http://127.0.0.1:41830`;');
  expect(judgeInstalledOrigin(longerPort, suiteOrigin).type).toBe('unknown');
});

it('refuses a live-reload build, whose scripts come from elsewhere', () => {
  const files = installedFiles(suiteOrigin, 'let n=`http://127.0.0.1:4183`;');
  const config = {
    ...JSON.parse(files.capacitorConfigJson),
    server: { url: 'http://10.0.0.5:5173' },
  };
  expect(
    judgeInstalledOrigin({ ...files, capacitorConfigJson: JSON.stringify(config) }, suiteOrigin),
  ).toEqual({ type: 'unknown', reason: 'it loads its web app from http://10.0.0.5:5173' });

  const scheme = { ...JSON.parse(files.capacitorConfigJson), server: { androidScheme: 'https' } };
  expect(
    judgeInstalledOrigin({ ...files, capacitorConfigJson: JSON.stringify(scheme) }, suiteOrigin),
  ).toEqual({ type: 'suite' });
});

it('finds the base APK among split APKs', () => {
  const output =
    'package:/data/app/~~a==/app.speely.diary-b==/split_config.arm64_v8a.apk\n' +
    'package:/data/app/~~a==/app.speely.diary-b==/base.apk\n';
  expect(baseApkPath(output)).toBe('/data/app/~~a==/app.speely.diary-b==/base.apk');
  expect(baseApkPath('')).toBeUndefined();
});

it('refuses before any test when the app is missing or its APK cannot be located', async () => {
  const notInstalled = vi.fn(async () => {
    throw Object.assign(new Error('exit 1'), { stdout: '', stderr: '' });
  });
  await expect(assertInstalledAppTargets(notInstalled, suiteOrigin)).rejects.toThrow(
    /Cannot tell which server.*not installed[\s\S]*SPEELY_API_ORIGIN=http:\/\/127\.0\.0\.1:4183/,
  );

  const noBaseApk = vi.fn(async () => ({ stdout: 'package:/data/app/x/split_config.apk\n' }));
  await expect(assertInstalledAppTargets(noBaseApk, suiteOrigin)).rejects.toThrow('no base.apk');
  expect(noBaseApk).toHaveBeenCalledTimes(1);
});

it('names the acceptance build steps, not adb reverse, when the installed app targets another deployment', async () => {
  const stagingOrigin = 'https://staging.speely.app';
  const notInstalled = vi.fn(async () => {
    throw Object.assign(new Error('exit 1'), { stdout: '', stderr: '' });
  });
  const refusal = assertInstalledAppTargets(
    notInstalled,
    stagingOrigin,
    acceptanceBuildInstructions(stagingOrigin),
  );
  await expect(refusal).rejects.toThrow(
    /SPEELY_ACCEPTANCE_BASE_URL=https:\/\/staging\.speely\.app npx tsx scripts\/build\/acceptance-android\.ts/,
  );
  await expect(refusal).rejects.not.toThrow(/adb reverse/);
});

it('captures the display that is on when a folding phone has two', () => {
  const display = (id: string, state: string) =>
    `  DisplayDeviceInfo{"내장 화면": uniqueId="local:${id}", 1248 x 1972, modeId 3, type INTERNAL, state ${state}, committedState ${state}, FLAG_TRUSTED}`;
  expect(
    screenDisplayId(
      [display('4630947004648141459', 'OFF'), display('4630947123231501204', 'ON')].join('\n'),
    ),
  ).toBe('4630947123231501204');
  expect(screenDisplayId([display('11', 'OFF'), display('12', 'OFF')].join('\n'))).toBe('11');
  expect(screenDisplayId(display('11', 'ON'))).toBeUndefined();
  expect(
    screenDisplayId(
      [display('11', 'ON'), '  DisplayDeviceInfo{"가상": uniqueId="virtual:app:1", state ON,'].join(
        '\n',
      ),
    ),
  ).toBeUndefined();
});

it('reads both kinds of build evidence from the base APK the phone has installed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'speely-installed-apk-test-'));
  try {
    const evidence = { version: 1, sourceSha256: { 'app/app.ts': 'f'.repeat(64) } };
    mkdirSync(join(root, 'assets/public'), { recursive: true });
    writeFileSync(join(root, 'assets/public/speely-web-build.json'), JSON.stringify(evidence));
    writeFileSync(
      join(root, 'assets/public/speely-native-build.json'),
      JSON.stringify({ native: 1 }),
    );
    execFileSync('zip', ['-q', '-r', join(root, 'app.apk'), 'assets'], { cwd: root });
    const calls: string[] = [];
    const run: RunAdb = async (...args) => {
      calls.push(args.join(' '));
      if (args[0] === 'shell') return { stdout: 'package:/data/app/speely/base.apk\n' };
      execFileSync('cp', [join(root, 'app.apk'), args[2]]);
      return { stdout: '' };
    };
    expect(await readInstalledBuildEvidence(run)).toEqual({
      web: evidence,
      android: { native: 1 },
    });
    expect(calls[1]).toMatch(/^pull \/data\/app\/speely\/base\.apk /);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
