import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  reporter: [['list'], ['json',{outputFile:'reports/browser-results.json'}]],
  testDir: './tests/e2e', fullyParallel: false, workers: 1, timeout: 45000,
  use: { baseURL: 'http://127.0.0.1:4173', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{name:'desktop',use:{...devices['Desktop Chrome']}},{name:'mobile',use:{...devices['iPhone 13'],defaultBrowserType:'chromium'}}],
  webServer: [
    {command:'npx tsx server/index.ts',url:'http://127.0.0.1:8788/api/health',reuseExistingServer:false,env:{JEV_KEY:process.env.SPEELY_REAL_JEV==='1'?(process.env.JEV_KEY??''):'',PORT:'8788',SPEELY_DB:'.data/e2e.sqlite',SPEELY_ORIGINS:'http://127.0.0.1:4173'}},
    {command:'npx vite --host 127.0.0.1 --port 4173 --strictPort',url:'http://127.0.0.1:4173',reuseExistingServer:false,env:{SPEELY_API_PROXY:'http://127.0.0.1:8788'}},
  ],
});
