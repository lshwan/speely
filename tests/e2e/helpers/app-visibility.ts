import type { Page } from '@playwright/test';

/** Headless tabs never hide; report the state the way a backgrounded tab or app would. */
export async function showAs(page: Page, state: 'visible' | 'hidden'): Promise<void> {
  await page.evaluate(visibility => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}
