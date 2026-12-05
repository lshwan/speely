import { chromium, type Browser } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  detectExitCode,
  detectReport,
  offMachineBlockingProxy,
  pageFindingsSchema,
  parseDetectArguments,
  type DetectPlan,
  type PageScan,
  type Viewport,
} from './impeccable-detector';

const detectorBundleUrl = new URL(
  '../../.claude/skills/impeccable/detector/detect-antipatterns-browser.js',
  import.meta.url,
);

// Without this the bundle scans and draws its overlay on load; detect alone leaves the page as found.
const disableAutoScan = 'window.__IMPECCABLE_CONFIG__ = { autoScan: false };';

type PageTarget = { browser: Browser; bundle: string; url: URL; viewport: Viewport };

async function scanPage(plan: DetectPlan, target: PageTarget): Promise<PageScan> {
  const { browser, bundle, url, viewport } = target;
  // The served app's CSP allows only its own script files; the bundle goes in as an inline script.
  const context = await browser.newContext({
    bypassCSP: true,
    viewport,
    storageState: plan.storageStatePath,
  });
  try {
    await context.addInitScript({ content: disableAutoScan });
    const page = await context.newPage();

    const response = await page.goto(url.href, { waitUntil: 'networkidle' });
    if (!response?.ok())
      throw new Error(`The page answered ${response?.status() ?? 'nothing'}, not the page to scan`);

    await page.addScriptTag({ content: bundle });
    const elements = pageFindingsSchema.parse(
      await page.evaluate('window.impeccableDetectAsync()'),
    );
    return { url: url.href, viewport, elements };
  } catch (error) {
    throw new Error(`Could not scan ${url.href} at ${viewport.width}x${viewport.height}`, {
      cause: error,
    });
  } finally {
    await context.close();
  }
}

async function scanAll(plan: DetectPlan, bundle: string): Promise<PageScan[]> {
  const browser = await chromium.launch({ proxy: offMachineBlockingProxy });
  try {
    const scans: PageScan[] = [];
    for (const url of plan.urls) {
      for (const viewport of plan.viewports) {
        scans.push(await scanPage(plan, { browser, bundle, url, viewport }));
      }
    }
    return scans;
  } finally {
    await browser.close();
  }
}

try {
  const plan = parseDetectArguments(process.argv.slice(2));
  const scans = await scanAll(plan, await readFile(detectorBundleUrl, 'utf8'));
  console.log(plan.output === 'json' ? JSON.stringify(scans, null, 2) : detectReport(scans));
  process.exitCode = detectExitCode(scans);
} catch (error) {
  console.error(error instanceof Error ? error : String(error));
  process.exitCode = 1;
}
