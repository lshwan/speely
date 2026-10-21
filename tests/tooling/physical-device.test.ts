import { expect, it, vi } from 'vitest';
import {
  assertCaptureIdle,
  assertPhysicalHardware,
  isCaptureEnabled,
  isEmulatorHardware,
  physicalDeviceSerial,
  redirectApi,
  reverseTarget,
} from '../../scripts/device/android/physical-device';
import {
  deviceRunFilePath,
  deviceRunId,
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
  for (const name of [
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
