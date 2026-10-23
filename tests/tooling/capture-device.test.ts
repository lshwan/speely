import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import {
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
