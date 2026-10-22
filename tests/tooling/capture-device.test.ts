import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import {
  isListenerApproved,
  isSmsPermissionGranted,
  shellQuoted,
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

it('quotes text so a POSIX shell hands it over as one unchanged argument', () => {
  const text = '12,340원 일시불 it\'s $HOME `id` "x" ; 끝';
  expect(execFileSync('sh', ['-c', `printf %s ${shellQuoted(text)}`], { encoding: 'utf8' })).toBe(
    text,
  );
});
