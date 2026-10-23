import { expect, test as base, type Browser, type Page } from '@playwright/test';
import { webDevice, type Device } from '../../device/helpers/devices';
import { waitForGlobalBudget } from '../../e2e/helpers/route-budget';
import type { AcceptanceTarget } from './acceptance-target';
import { mailboxSettings, openMailbox, type Mailbox } from './mailbox';
import { accountRegistry, type AccountRegistry } from './synthetic-accounts';

type AcceptanceFixtures = {
  /** Before each case: room in the per-address request budget its browsers share. */
  requestBudget: void;
  accounts: AccountRegistry;
  /** The web app in this project's browser, opened on the target. */
  onWeb: Device;
  /** Another browser of the same kind: a second device or a second person. */
  openWeb: () => Promise<Device>;
};

/** Set by the acceptance configs, which parse the target once before any case starts. */
export type AcceptanceOptions = { acceptanceTarget: AcceptanceTarget | undefined };

type AcceptanceWorkerFixtures = AcceptanceOptions & {
  target: AcceptanceTarget;
  mailbox: Mailbox;
};

/** Page errors fail the case: an app that threw on the deployment is not accepted. */
function watchPageErrors(page: Page, pageErrors: string[]): void {
  page.on('pageerror', error => pageErrors.push(String(error)));
}

async function openProjectPage(browser: Browser, origin: string): Promise<Page> {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = test.info().project.use;
  const context = await browser.newContext({
    baseURL: origin,
    viewport,
    userAgent,
    deviceScaleFactor,
    isMobile,
    hasTouch,
  });
  return context.newPage();
}

// Two thirds of the server's 180 anonymous requests a minute per address; page loads and static files count.
const requestsPerCaseBudget = 120;

export const test = base.extend<AcceptanceFixtures, AcceptanceWorkerFixtures>({
  requestBudget: [
    async ({ target }, provideBudget) => {
      await waitForGlobalBudget(requestsPerCaseBudget, target.origin);
      await provideBudget();
    },
    { auto: true },
  ],
  acceptanceTarget: [undefined, { option: true, scope: 'worker' }],
  target: [
    async ({ acceptanceTarget }, provideTarget) => {
      if (!acceptanceTarget)
        throw new Error(
          'Run the acceptance cases through playwright.acceptance.config.ts or playwright.acceptance-phone.config.ts',
        );
      await provideTarget(acceptanceTarget);
    },
    { scope: 'worker' },
  ],
  mailbox: [
    async ({ target }, provideMailbox) => {
      await provideMailbox(openMailbox(mailboxSettings(process.env, target), target));
    },
    { scope: 'worker' },
  ],
  accounts: async ({ mailbox, target }, provideAccounts, testInfo) => {
    const { registry, cleanUp } = accountRegistry(mailbox);
    await provideAccounts(registry);
    await cleanUp(target.origin, { casePassed: testInfo.status === testInfo.expectedStatus });
  },
  onWeb: async ({ page }, provideDevice) => {
    const pageErrors: string[] = [];
    watchPageErrors(page, pageErrors);
    await page.goto('/');
    await provideDevice(webDevice(page));
    expect(pageErrors, 'web page errors').toEqual([]);
  },
  openWeb: async ({ browser, target }, provideOpener) => {
    const pages: Page[] = [];
    const pageErrors: string[] = [];
    await provideOpener(async () => {
      const page = await openProjectPage(browser, target.origin);
      pages.push(page);
      watchPageErrors(page, pageErrors);
      await page.goto('/');
      return webDevice(page);
    });
    for (const page of pages) await page.context().close();
    expect(pageErrors, 'second browser page errors').toEqual([]);
  },
});

export { expect };
