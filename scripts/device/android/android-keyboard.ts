import { expect } from '@playwright/test';

// A real Back action dismisses the Android IME; never force a click through it.
export async function dismissAndroidKeyboard(run: (...args: string[]) => string) {
  const visible = () =>
    /\bmInputShown=true\b/.test(run('shell', 'dumpsys input_method | grep -m 1 mInputShown'));
  if (visible()) run('shell', 'input', 'keyevent', '4');
  await expect.poll(visible).toBe(false);
}
