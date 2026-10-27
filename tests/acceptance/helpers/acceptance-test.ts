import { expect, test as base, type Browser, type Page } from '@playwright/test';
import { webDevice, type Device } from '../../device/helpers/devices';
import { waitForDeletionResultBudget, waitForGlobalBudget } from '../../e2e/helpers/route-budget';
import type { AcceptanceTarget } from './acceptance-target';
import {
  attachRateLimitedCounts,
  blockProduction,
  unexpectedAppErrors,
  watchAppErrors,
  type AppError,
} from './browser-guards';
import { caseTraces, watchContextTraces, type CaseTraces } from './case-traces';
import { mailboxSettings, openMailbox, type Mailbox } from './mailbox';
import { accountRegistry, settleCaseAccounts, type AccountRegistry } from './synthetic-accounts';

type AcceptanceFixtures = {
  /** Before each case: room in the per-address request budgets its browsers share. */
  requestBudget: void;
  /** The trace ids and account ids the case's records are found by after the run. */
  traces: CaseTraces;
  accounts: AccountRegistry;
  /** The web app in this project's browser, opened on the target. */
  onWeb: Device;
  /** Another browser of the same kind: a second device or a second person. */
  openWeb: () => Promise<Device>;
};

/** Set by the acceptance configs, which parse the target once before any case starts. */
export type AcceptanceOptions = {
  acceptanceTarget: AcceptanceTarget | undefined;
  /** When set, the cases keep their accounts and list them here: the staging upgrade rehearsal's seed. */
  keptAccountsFile: string | undefined;
};

type AcceptanceWorkerFixtures = AcceptanceOptions & {
  target: AcceptanceTarget;
  mailbox: Mailbox;
};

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
    async ({ target, request }, provideBudget) => {
      await waitForGlobalBudget(requestsPerCaseBudget, target.origin);
      // Every signed-in web app checks its erasure receipts on this anonymous route, under its own 20/min per address.
      await waitForDeletionResultBudget(request, target.origin);
      await provideBudget();
    },
    { auto: true },
  ],
  traces: [
    async ({ target }, provideTraces, testInfo) => {
      const traces = caseTraces(target.origin);
      await provideTraces(traces);
      traces.annotate(testInfo);
    },
    { auto: true },
  ],
  acceptanceTarget: [undefined, { option: true, scope: 'worker' }],
  keptAccountsFile: [undefined, { option: true, scope: 'worker' }],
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
  accounts: async ({ mailbox, target, keptAccountsFile, traces }, provideAccounts) => {
    const accounts = accountRegistry(mailbox);
    await provideAccounts(accounts.registry);
    await settleCaseAccounts(accounts, { origin: target.origin, traces, keptAccountsFile });
  },
  // An app that threw, logged an error, met a 5xx or reached for production on the deployment is not accepted.
  onWeb: async ({ page, target, traces }, provideDevice, testInfo) => {
    const appErrors: AppError[] = [];
    watchContextTraces(page.context(), traces);
    await blockProduction(page.context(), { appErrors });
    watchAppErrors(page, { origin: target.origin, appErrors });
    await page.goto('/');
    await provideDevice(webDevice(page));
    await attachRateLimitedCounts(testInfo, { name: 'web-rate-limited', appErrors });
    expect(unexpectedAppErrors(appErrors, testInfo.annotations), 'web app errors').toEqual([]);
  },
  openWeb: async ({ browser, target, traces }, provideOpener, testInfo) => {
    const pages: Page[] = [];
    const appErrors: AppError[] = [];
    await provideOpener(async () => {
      const page = await openProjectPage(browser, target.origin);
      pages.push(page);
      watchContextTraces(page.context(), traces);
      await blockProduction(page.context(), { appErrors });
      watchAppErrors(page, { origin: target.origin, appErrors });
      await page.goto('/');
      return webDevice(page);
    });
    for (const page of pages) await page.context().close();
    await attachRateLimitedCounts(testInfo, { name: 'second-browser-rate-limited', appErrors });
    expect(
      unexpectedAppErrors(appErrors, testInfo.annotations),
      'second browser app errors',
    ).toEqual([]);
  },
});

export { expect };
