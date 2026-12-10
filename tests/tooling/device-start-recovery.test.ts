import { chromium, type Page } from '@playwright/test';
import { expect, test } from 'vitest';
import { ensureSignedOut, type HelperStep } from '../device/helpers/account-screens';
import type { Device } from '../device/helpers/devices';

const connectionErrorScreen = '<button>연결 다시 시도</button>';
const signInScreen = '<div class="auth-form"><form><input aria-label="이메일" /></form></div>';
const browserLaunchTimeoutMs = 60000;

/** A device whose app fails its first session check and reaches the sign-in form once restarted. */
async function deviceFailingFirstSessionCheck(page: Page): Promise<{
  device: Device;
  restarts: () => number;
}> {
  await page.setContent(connectionErrorScreen);
  let restartCount = 0;
  const device: Device = {
    name: 'phone',
    page: () => page,
    press: target => target.click(),
    restart: async () => {
      restartCount++;
      await page.setContent(signInScreen);
    },
  };
  return { device, restarts: () => restartCount };
}

// The staging phone step's worker fixture signs the phone out after its last case, outside any test.
test(
  'outside any test, a start on the connection-error screen restarts once and records it where the caller says',
  async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const { device, restarts } = await deviceFailingFirstSessionCheck(page);
      const recorded: HelperStep[] = [];

      await ensureSignedOut(device, step => recorded.push(step));

      expect(restarts()).toBe(1);
      expect(recorded).toEqual([
        { type: 'connection-error-restart', description: 'phone restart 1' },
      ]);
      expect(await page.locator('.auth-form form').isVisible()).toBe(true);
    } finally {
      await browser.close();
    }
  },
  browserLaunchTimeoutMs,
);
