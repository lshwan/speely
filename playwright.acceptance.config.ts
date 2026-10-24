import { defineConfig, devices } from '@playwright/test';
import type { AcceptanceOptions } from './tests/acceptance/helpers/acceptance-test';
import {
  acceptanceUrlVariable,
  parseAcceptanceTarget,
} from './tests/acceptance/helpers/acceptance-target';
import {
  acceptanceReportPath,
  keptAccountsVariable,
  runLabelVariable,
} from './tests/acceptance/helpers/kept-accounts';

// The acceptance suite's web cases (tests/acceptance/web): a deployed URL in, no local server, proxy or database.
// Pass means every case passed once: no retries, no skips.
const target = parseAcceptanceTarget(process.env[acceptanceUrlVariable]);

export default defineConfig<object, AcceptanceOptions>({
  testDir: './tests/acceptance/web',
  // One client address shares the deployment's per-address limits; cases run one at a time.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  failOnFlakyTests: true,
  timeout: 240000,
  expect: { timeout: 20000 },
  reporter: [
    ['list'],
    [
      'json',
      { outputFile: acceptanceReportPath('acceptance-results', process.env[runLabelVariable]) },
    ],
  ],
  metadata: { target: target.origin },
  use: {
    baseURL: target.origin,
    acceptanceTarget: target,
    keptAccountsFile: process.env[keptAccountsVariable] || undefined,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
});
