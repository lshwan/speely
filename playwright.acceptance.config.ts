import { defineConfig, devices } from '@playwright/test';

// The acceptance suite runs against a deployed Speely: staging (infra/scripts/staging.sh) or any
// base URL it is given. It starts no server of its own.
const baseURL = process.env.SPEELY_ACCEPTANCE_BASE_URL;

if (!baseURL) throw new Error('Set SPEELY_ACCEPTANCE_BASE_URL to the deployment under test.');

export default defineConfig({
  reporter: [['list'], ['json', { outputFile: 'reports/acceptance-results.json' }]],
  testDir: './tests/acceptance',
  workers: 1,
  retries: 0,
  timeout: 120000,
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
});
