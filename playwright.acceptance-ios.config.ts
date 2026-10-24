import { defineConfig } from '@playwright/test';
import type { AcceptanceOptions } from './tests/acceptance/helpers/acceptance-test';
import {
  acceptanceUrlVariable,
  parseAcceptanceTarget,
  phoneAcceptanceOrigin,
} from './tests/acceptance/helpers/acceptance-target';
import {
  acceptanceReportPath,
  keptAccountsVariable,
  runLabelVariable,
} from './tests/acceptance/helpers/kept-accounts';

// The acceptance suite's iOS cases: the candidate's iOS app, built once with the deployment's HTTPS origin in
// it (tests/acceptance/helpers/ios-global-setup.ts), on a simulator of its own, each case one XCUITest read
// back through the API. Only an HTTPS deployment other than production is accepted.
const origin = phoneAcceptanceOrigin(process.env[acceptanceUrlVariable]);
const target = parseAcceptanceTarget(origin);

// The XCUITest run's own wall clock (scripts/device/ios/xcode-tests.ts) plus the API checks around it.
const iosCaseTimeoutMs = 30 * 60 * 1000;

export default defineConfig<object, AcceptanceOptions>({
  testDir: './tests/acceptance/ios',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  failOnFlakyTests: true,
  timeout: iosCaseTimeoutMs,
  expect: { timeout: 20000 },
  globalSetup: './tests/acceptance/helpers/ios-global-setup.ts',
  reporter: [
    ['list'],
    [
      'json',
      { outputFile: acceptanceReportPath('acceptance-ios-results', process.env[runLabelVariable]) },
    ],
  ],
  use: {
    baseURL: origin,
    acceptanceTarget: target,
    keptAccountsFile: process.env[keptAccountsVariable] || undefined,
    trace: 'off',
    screenshot: 'off',
  },
  projects: [{ name: 'ios' }],
});
