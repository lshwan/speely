import { defineConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { defaultAppApiPort, defaultStatementsDirectory, deviceLedgerDirectory, deviceServerPort, isDeviceLedgerPath, type DeviceRunSettings } from './tests/device/helpers/device-settings';

// Workers re-evaluate this config; the inherited variable keeps one database per run.
process.env.SPEELY_DEVICE_DB ??= `${deviceLedgerDirectory}/device-${Date.now()}.sqlite`;
// Teardown deletes this file: never let an inherited value name a real ledger.
if (!isDeviceLedgerPath(process.env.SPEELY_DEVICE_DB)) throw new Error(`SPEELY_DEVICE_DB must be ${deviceLedgerDirectory}/device-<digits>.sqlite`);
mkdirSync(deviceLedgerDirectory, { recursive: true });

const appApiPort = Number(process.env.SPEELY_DEVICE_API_PORT ?? defaultAppApiPort);
if (!Number.isInteger(appApiPort) || appApiPort < 1024 || appApiPort > 65535) throw new Error('SPEELY_DEVICE_API_PORT must be an integer port 1024..65535');

const settings: DeviceRunSettings = {
  adbPath: process.env.SPEELY_ADB ?? 'adb',
  appApiPort,
  statementsDirectory: process.env.SPEELY_DEVICE_STATEMENTS ?? defaultStatementsDirectory,
  databasePath: process.env.SPEELY_DEVICE_DB,
};

export default defineConfig({
  reporter: [['list'], ['json', { outputFile: 'reports/device-results.json' }]],
  testDir: './tests/device',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 300000,
  globalSetup: './tests/device/helpers/global-setup.ts',
  metadata: settings,
  // Page screenshots and traces stall on an attached Android WebView; failures attach an adb screencap instead.
  use: { trace: 'off', screenshot: 'off', actionTimeout: 30000 },
  // No Jev key, server model or mail provider: real statement merchants never leave the machine, and sign-up sends no mail.
  webServer: {
    command: 'npx tsx server/index.ts',
    url: `http://127.0.0.1:${deviceServerPort}/api/health`,
    reuseExistingServer: false,
    env: {
      TYPESAFE_API_KEY: '',
      SPEELY_SERVER_MODEL: '',
      // Mail settings are all-or-nothing; blank every one so an exported partial set cannot stop the server.
      SPEELY_MAIL_PROVIDER: '',
      SPEELY_MAIL_API_KEY: '',
      SPEELY_MAIL_FROM: '',
      SPEELY_PUBLIC_WEB_ORIGIN: '',
      PORT: String(deviceServerPort),
      SPEELY_DB: settings.databasePath,
      SPEELY_ORIGINS: 'https://localhost',
    },
  },
});
