import { execFileSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import type { DeviceAdb } from '../device/helpers/adb';
import {
  assertShellNotificationRoom,
  clearShellNotifications,
  isListenerApproved,
  isSmsPermissionGranted,
  shellQuoted,
  smsPermissionAnswerOf,
} from '../device/helpers/capture-device';

it("finds the app's listener among the approved ones in either component spelling", () => {
  const others = 'com.example.watch/com.example.watch.Listener';
  expect(
    isListenerApproved(
      `${others}:app.speely.diary/app.speely.diary.FinancialNotificationListener\n`,
    ),
  ).toBe(true);
  expect(isListenerApproved(`app.speely.diary/.FinancialNotificationListener:${others}`)).toBe(
    true,
  );
  expect(isListenerApproved(`${others}\n`)).toBe(false);
  expect(isListenerApproved('null\n')).toBe(false);
  expect(
    isListenerApproved('app.speely.diary/app.speely.diary.FinancialNotificationListenerX'),
  ).toBe(false);
});

it('reads the runtime SMS grant from the package dump', () => {
  const dump = (granted: boolean) =>
    `    runtime permissions:\n      android.permission.RECEIVE_SMS: granted=${granted}, flags=[ USER_SENSITIVE_WHEN_GRANTED ]\n`;
  expect(isSmsPermissionGranted(dump(true))).toBe(true);
  expect(isSmsPermissionGranted(dump(false))).toBe(false);
  expect(isSmsPermissionGranted('    runtime permissions:\n')).toBe(false);
});

it("reads the user's past SMS answer, so a case can put back a denial with don't ask again", () => {
  const dump = (grant: string) =>
    `    install permissions:\n      android.permission.INTERNET: granted=true\n    runtime permissions:\n      android.permission.RECEIVE_SMS: ${grant}\n`;
  expect(
    smsPermissionAnswerOf(
      dump('granted=false, flags=[ USER_SET|USER_FIXED|USER_SENSITIVE_WHEN_GRANTED]'),
    ),
  ).toEqual({
    granted: false,
    userFlags: ['user-set', 'user-fixed'],
  });
  expect(
    smsPermissionAnswerOf(dump('granted=true, flags=[ USER_SET|USER_SENSITIVE_WHEN_GRANTED ]')),
  ).toEqual({
    granted: true,
    userFlags: ['user-set'],
  });
  expect(smsPermissionAnswerOf('    runtime permissions:\n')).toEqual({
    granted: false,
    userFlags: [],
  });
});

it('quotes text so a POSIX shell hands it over as one unchanged argument', () => {
  const text = '12,340원 일시불 it\'s $HOME `id` "x" ; 끝';
  expect(execFileSync('sh', ['-c', `printf %s ${shellQuoted(text)}`], { encoding: 'utf8' })).toBe(
    text,
  );
});

afterEach(() => {
  vi.useRealTimers();
});

/** A phone whose shell runs each command in a POSIX shell, with `cmd` defined by this function body. */
function phoneShell(cmdBody: () => string) {
  const commands: string[][] = [];
  const run = async (...args: string[]) => {
    commands.push(args);
    if (args[1] !== undefined && args[1].startsWith('keys=')) {
      const script = `cmd() { ${cmdBody()}; }\n${args[1]}`;
      return { stdout: execFileSync('sh', ['-c', script], { encoding: 'utf8' }) };
    }
    return { stdout: '' };
  };
  const adb: DeviceAdb = {
    serial: 'R3CX20RKAED',
    run,
    runSync: () => '',
    screenshot: async () => Buffer.alloc(0),
  };
  return { adb, commands };
}

/** A phone whose `cmd notification list` prints these active keys. */
function phoneListing(activeKeys: () => ReadonlyArray<string>) {
  return phoneShell(
    () =>
      activeKeys()
        .map(key => `printf '%s\\n' ${shellQuoted(key)}`)
        .join('; ') || ':',
  );
}

const shellKey = (tag: string) => `0|com.android.shell|2020|${tag}|2000`;
const syntheticKeys = (count: number) =>
  Array.from({ length: count }, (_, i) => shellKey(`speely-capture-${i}`));

it("refuses a run when the shell package is near Android's notification cap, counting only its keys", async () => {
  const userKey = '0|com.example.chat|1|room|10123';
  const near = phoneListing(() => [...syntheticKeys(41), userKey]);
  await expect(assertShellNotificationRoom(near.adb)).rejects.toThrow(
    'The phone holds 41 com.android.shell notifications and Android drops new ones at 50; clear them with `adb -s R3CX20RKAED shell am force-stop com.android.shell`',
  );

  const roomy = phoneListing(() => [...syntheticKeys(40), userKey, userKey]);
  await expect(assertShellNotificationRoom(roomy.adb)).resolves.toBeUndefined();
  await expect(assertShellNotificationRoom(phoneListing(() => []).adb)).resolves.toBeUndefined();
});

it('refuses a run when the phone cannot list its notifications, rather than counting none', async () => {
  const unlisted = phoneShell(() => 'echo "Unknown command: list"; return 255');
  await expect(assertShellNotificationRoom(unlisted.adb)).rejects.toThrow('Command failed');
});

it("clears the shell package's notifications with a force-stop and waits until Android has cancelled them", async () => {
  let active = syntheticKeys(3);
  const phone = phoneListing(() => {
    const listed = active;
    if (phone.commands.some(command => command.includes('force-stop'))) active = [];
    return listed;
  });
  await clearShellNotifications(phone.adb);
  expect(phone.commands[0]).toEqual(['shell', 'am', 'force-stop', 'com.android.shell']);
  expect(phone.commands.length).toBe(3);
});

it('fails the teardown when the shell package keeps its notifications after the force-stop', async () => {
  vi.useFakeTimers();
  const phone = phoneListing(() => syntheticKeys(2));
  const cleared = clearShellNotifications(phone.adb);
  const failed = expect(cleared).rejects.toThrow(
    'com.android.shell still holds notifications after a force-stop',
  );
  await vi.advanceTimersByTimeAsync(11000);
  await failed;
});
