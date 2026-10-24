import { defineConfig, devices } from '@playwright/test';
import type { AcceptanceOptions } from './tests/acceptance/helpers/acceptance-test';
import {
  acceptanceUrlVariable,
  parseAcceptanceTarget,
  phoneAcceptanceOrigin,
} from './tests/acceptance/helpers/acceptance-target';
import {
  acceptanceOutputDirectory,
  acceptanceReportPath,
  keptAccountsVariable,
  runLabelVariable,
} from './tests/acceptance/helpers/kept-accounts';

// The acceptance suite's real-phone cases: the installed app, built for the deployment under test
// (scripts/build/acceptance-android.ts), on the phone SPEELY_PHYSICAL_SERIAL names, with a desktop browser as the
// second device. Only an HTTPS deployment other than production is accepted.
const origin = phoneAcceptanceOrigin(process.env[acceptanceUrlVariable]);
const target = parseAcceptanceTarget(origin);
const onDeviceDesignCase = /on-device-design\.spec\.ts$/;

export default defineConfig<object, AcceptanceOptions>({
  testDir: './tests/acceptance/phone',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  failOnFlakyTests: true,
  timeout: 300000,
  expect: { timeout: 20000 },
  globalSetup: './tests/acceptance/helpers/phone-global-setup.ts',
  outputDir: acceptanceOutputDirectory('acceptance-phone', process.env[runLabelVariable]),
  reporter: [
    ['list'],
    [
      'json',
      {
        outputFile: acceptanceReportPath('acceptance-phone-results', process.env[runLabelVariable]),
      },
    ],
  ],
  // Page screenshots and traces stall on an attached Android WebView; failures attach an adb screencap instead.
  use: {
    ...devices['Desktop Chrome'],
    baseURL: origin,
    acceptanceTarget: target,
    keptAccountsFile: process.env[keptAccountsVariable] || undefined,
    trace: 'off',
    screenshot: 'off',
    actionTimeout: 30000,
  },
  // The full model download and on-device design take about 25 minutes, so that case runs after every other.
  projects: [
    { name: 'phone', testIgnore: onDeviceDesignCase },
    { name: 'phone-model', testMatch: onDeviceDesignCase, dependencies: ['phone'] },
  ],
});
