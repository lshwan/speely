import { defineConfig, devices, type ReporterDescription } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import {
  currentE2eSlot,
  e2eRunDirectory,
  e2eSlotApiPort,
  e2eSlotDatabase,
  e2eSlotOrigin,
  e2eSlotPort,
  e2eWorkerCount,
  fixedSpecOrigin,
} from './tests/e2e/helpers/e2e-servers';
import { requireJevKey } from './scripts/operations/jev-key';

// Workers re-evaluate this config; the inherited variable keeps one run directory per run.
process.env.SPEELY_E2E_RUN ??= `.cache/e2e/browser-${Date.now()}`;
mkdirSync(e2eRunDirectory(), { recursive: true });

const workerCount = e2eWorkerCount();

// Tablet specs set their own orientations; the phone and desktop projects would only repeat them at the wrong size.
const tabletSpecs = /tablet-[^/]*\.spec\.ts$/;

// The API servers inherit the key from the environment; it is never listed in env, since the JSON report records the config.
requireJevKey(process.env, 'The browser suite');

function apiServer(slot: number) {
  const port = e2eSlotApiPort(slot);

  return {
    command: 'npx tsx server/index.ts',
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
    env: {
      PORT: String(port),
      SPEELY_DB: e2eSlotDatabase(slot),
      SPEELY_ORIGINS: [...new Set([e2eSlotOrigin(slot), fixedSpecOrigin])].join(','),
    },
  };
}

function webServer(slot: number) {
  return {
    command: `npx vite --host 127.0.0.1 --port ${e2eSlotPort(slot)} --strictPort`,
    // Slots share Vite's dependency cache; waiting for an optimized dependency lets slot 0 write it before the next slot starts.
    url: `${e2eSlotOrigin(slot)}/node_modules/.vite/deps/react.js`,
    reuseExistingServer: false,
    env: { SPEELY_API_PROXY: `http://127.0.0.1:${e2eSlotApiPort(slot)}` },
  };
}

// CI shards the suite across jobs; each shard's blob report is merged into one report afterwards.
const shardReporters: ReporterDescription[] = process.env.CI ? [['blob']] : [];

export default defineConfig({
  reporter: [['list'], ['json', { outputFile: 'reports/browser-results.json' }], ...shardReporters],
  testDir: './tests/e2e',
  fullyParallel: true,
  workers: workerCount,
  timeout: 45000,
  use: {
    baseURL: e2eSlotOrigin(currentE2eSlot()),
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', testIgnore: tabletSpecs, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'mobile',
      testIgnore: tabletSpecs,
      use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' },
    },
    {
      name: 'tablet',
      testMatch: tabletSpecs,
      use: { ...devices['iPad Pro 11'], defaultBrowserType: 'chromium' },
    },
  ],
  webServer: Array.from({ length: workerCount }, (_, slot) => [
    apiServer(slot),
    webServer(slot),
  ]).flat(),
});
