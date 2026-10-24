import { defineConfig, devices } from '@playwright/test';
import { requireJevKey } from './scripts/operations/jev-key';

// table-review.spec.ts asks the real Jev; the local beta server inherits the key from the environment.
requireJevKey(process.env, 'The compiled file suite');

export default defineConfig({
  globalSetup: './tests/e2e/compiled-file-setup.ts',
  globalTeardown: './tests/e2e/compiled-file-teardown.ts',
  metadata: { compiled: true },
  testDir: './tests/e2e',
  testMatch: ['workbook-import.spec.ts', 'file-encoding.spec.ts', 'table-review.spec.ts'],
  workers: 1,
  timeout: 45000,
  reporter: [['list'], ['json', { outputFile: 'reports/compiled-file-browser-results.json' }]],
  use: {
    baseURL: 'http://127.0.0.1:4186',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
  webServer: {
    command: 'npx tsx scripts/operations/local-beta.ts',
    url: 'http://127.0.0.1:4186/api/health',
    reuseExistingServer: false,
    env: {
      SPEELY_LOCAL_PORT: '4186',
      SPEELY_LOCAL_DB: `.cache/compiled-file-${Date.now()}.sqlite`,
    },
  },
});
