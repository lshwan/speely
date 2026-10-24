import { defineConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import {
  androidAppOrigin,
  defaultAppApiPort,
  defaultStatementsDirectory,
  deviceLedgerDirectory,
  deviceRunFilePath,
  deviceServerLogLevel,
  deviceServerPort,
  deviceWebOrigin,
  deviceWebPort,
  isDeviceLedgerPath,
  mailLinkOrigin,
  type DeviceRunSettings,
} from './tests/device/helpers/device-settings';
import {
  assertDeviceModelPrerequisites,
  deviceModelSpecFile,
  isDeviceModelRunRequested,
} from './tests/device/helpers/device-model';
import { mailOutboxVariable } from './tests/device/helpers/mail-outbox';
import { deviceResultsReportPath } from './scripts/device/run-log-records';
import { requireJevKey } from './scripts/operations/jev-key';

// Workers re-evaluate this config; the inherited variable keeps one database per run.
process.env.SPEELY_DEVICE_DB ??= `${deviceLedgerDirectory}/device-${Date.now()}.sqlite`;
// Teardown deletes this file: never let an inherited value name a real ledger.
if (!isDeviceLedgerPath(process.env.SPEELY_DEVICE_DB))
  throw new Error(`SPEELY_DEVICE_DB must be ${deviceLedgerDirectory}/device-<digits>.sqlite`);
mkdirSync(deviceLedgerDirectory, { recursive: true });

const appApiPort = Number(process.env.SPEELY_DEVICE_API_PORT ?? defaultAppApiPort);
if (!Number.isInteger(appApiPort) || appApiPort < 1024 || appApiPort > 65535)
  throw new Error('SPEELY_DEVICE_API_PORT must be an integer port 1024..65535');

// Jev runs for real through the suite server, on synthetic merchants only: the real-statement spec points the phone at
// a keyless server of its own. The key is inherited from the environment, never listed in webServer.env: the JSON
// report records the config.
requireJevKey(process.env, 'The device suite');

// The on-device design spec downloads the real model to the phone and asks the real Jev, so it runs only when asked
// for (SPEELY_DEVICE_MODEL=1), and then refuses to start without the model file.
const modelRunRequested = isDeviceModelRunRequested(process.env);
if (modelRunRequested) assertDeviceModelPrerequisites();

const settings: DeviceRunSettings = {
  adbPath: process.env.SPEELY_ADB ?? 'adb',
  appApiPort,
  statementsDirectory: process.env.SPEELY_DEVICE_STATEMENTS ?? defaultStatementsDirectory,
  databasePath: process.env.SPEELY_DEVICE_DB,
};

export default defineConfig({
  // The last reporter records a full run on its commit for the staging run's same-commit gate.
  reporter: [
    ['list'],
    ['json', { outputFile: deviceResultsReportPath }],
    ['./tests/device/helpers/suite-run-reporter.ts'],
  ],
  // A committed .only would narrow a run the gate counts as full.
  forbidOnly: true,
  testDir: './tests/device',
  testIgnore: modelRunRequested ? [] : [`**/${deviceModelSpecFile}`],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 300000,
  globalSetup: './tests/device/helpers/global-setup.ts',
  metadata: settings,
  // Page screenshots and traces stall on an attached Android WebView; failures attach an adb screencap instead.
  // baseURL is the web device: the Mac browser that plays the second device against the same server.
  use: { trace: 'off', screenshot: 'off', actionTimeout: 30000, baseURL: deviceWebOrigin },
  webServer: [
    {
      // The preload writes outgoing account mail to the run's outbox; no mail leaves the machine. The server's records
      // go to the run's log file, which each test's records are drawn from and teardown erases with the ledger.
      command: `node --import tsx --import ./tests/device/helpers/capture-mail.ts server/index.ts >> '${deviceRunFilePath(settings.databasePath, 'serverLog')}'`,
      url: `http://127.0.0.1:${deviceServerPort}/api/health`,
      reuseExistingServer: false,
      env: {
        SPEELY_MAIL_PROVIDER: 'resend',
        SPEELY_MAIL_API_KEY: 'device-suite-outbox',
        SPEELY_MAIL_FROM: 'sender@example.test',
        SPEELY_PUBLIC_WEB_ORIGIN: `${mailLinkOrigin}/`,
        [mailOutboxVariable]: deviceRunFilePath(settings.databasePath, 'mail'),
        PORT: String(deviceServerPort),
        SPEELY_DB: settings.databasePath,
        SPEELY_ORIGINS: [androidAppOrigin, deviceWebOrigin].join(','),
        SPEELY_LOG_LEVEL: deviceServerLogLevel,
      },
    },
    {
      command: `npx vite --host 127.0.0.1 --port ${deviceWebPort} --strictPort`,
      url: deviceWebOrigin,
      reuseExistingServer: false,
      env: { SPEELY_API_PROXY: `http://127.0.0.1:${deviceServerPort}` },
    },
  ],
});
