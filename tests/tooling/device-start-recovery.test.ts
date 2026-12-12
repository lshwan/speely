import { chromium, type Locator, type Page } from '@playwright/test';
import { expect, test } from 'vitest';
import { ensureSignedOut, waitForStart, type HelperStep } from '../device/helpers/account-screens';
import type { Device } from '../device/helpers/devices';

const connectionErrorScreen = '<button>연결 다시 시도</button>';
const signInScreen = '<div class="auth-form"><form><input aria-label="이메일" /></form></div>';
const ledgerScreen = '<aside aria-label="가계부 메뉴"><button>나의 다이어리</button></aside>';
const erasureScreen = '<main><h1>계정을 삭제했습니다</h1></main>';
const browserLaunchTimeoutMs = 60000;
const erasureScreenMs = 1000;
// Past the helpers' 30 s start bound, so a start that never settles fails inside the test.
const unsettledStartTimeoutMs = 45000;

/** A device whose restarts land on the sign-in form, counting them. */
function deviceRestartingToSignIn(page: Page): { device: Device; restarts: () => number } {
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

/** Run changeOnce before the locator's visibility reads: the screen changes as the helper looks. */
function withChangeOnFirstRead(locator: Locator, changeOnce: () => Promise<void>): Locator {
  return new Proxy(locator, {
    get(target, property) {
      if (property === 'isVisible')
        return async () => {
          await changeOnce();
          return target.isVisible();
        };
      const member: unknown = Reflect.get(target, property);
      return typeof member === 'function' ? member.bind(target) : member;
    },
  });
}

/**
 * A page whose screen goes to the erasure screen at the helper's first visibility read, then to the
 * sign-in form a moment later: a start that ends a deleted account's session, caught between reads.
 */
function pageErasingOnFirstRead(page: Page): Page {
  let changed = false;
  const changeOnce = async (): Promise<void> => {
    if (changed) return;
    changed = true;
    await page.setContent(`${erasureScreen}
      <script>
        setTimeout(() => { document.body.innerHTML = ${JSON.stringify(signInScreen)}; }, ${erasureScreenMs});
      </script>`);
  };
  return new Proxy(page, {
    get(target, property) {
      if (property === 'getByRole' || property === 'locator')
        return (...locatorArguments: Parameters<Page['locator']>) =>
          withChangeOnFirstRead(
            Reflect.apply(target[property], target, locatorArguments),
            changeOnce,
          );
      const member: unknown = Reflect.get(target, property);
      return typeof member === 'function' ? member.bind(target) : member;
    },
  });
}

async function withBrowserPage(run: (page: Page) => Promise<void>): Promise<void> {
  const browser = await chromium.launch();
  try {
    await run(await browser.newPage());
  } finally {
    await browser.close();
  }
}

// The staging phone step's worker fixture signs the phone out after its last case, outside any test.
test(
  'outside any test, a start on the connection-error screen restarts once and records it where the caller says',
  () =>
    withBrowserPage(async page => {
      await page.setContent(connectionErrorScreen);
      const { device, restarts } = deviceRestartingToSignIn(page);
      const recorded: HelperStep[] = [];

      await ensureSignedOut(device, step => recorded.push(step));

      expect(restarts()).toBe(1);
      expect(recorded).toEqual([
        { type: 'connection-error-restart', description: 'phone restart 1' },
      ]);
      expect(await page.locator('.auth-form form').isVisible()).toBe(true);
    }),
  browserLaunchTimeoutMs,
);

test(
  'a start whose ledger gives way to the erasure screen as it is read waits for the sign-in form without a restart',
  () =>
    withBrowserPage(async page => {
      await page.setContent(ledgerScreen);
      const { device, restarts } = deviceRestartingToSignIn(pageErasingOnFirstRead(page));
      const recorded: HelperStep[] = [];

      await ensureSignedOut(device, step => recorded.push(step));

      expect(recorded).toEqual([]);
      expect(restarts()).toBe(0);
      expect(await page.locator('.auth-form form').isVisible()).toBe(true);
    }),
  browserLaunchTimeoutMs,
);

test(
  'a start that stays on the erasure screen fails naming it, not as a connection error',
  () =>
    withBrowserPage(async page => {
      await page.setContent(erasureScreen);
      const { device } = deviceRestartingToSignIn(page);

      await expect(waitForStart(device)).rejects.toThrow(
        /no start screen in 30000 ms; it last showed the account erasure screen/,
      );
    }),
  unsettledStartTimeoutMs,
);
