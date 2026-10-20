import { readFile, appendFile } from 'node:fs/promises';

const report = JSON.parse(await readFile('reports/browser-results.json', 'utf8'));

const counts = Object.fromEntries(
  ['expected', 'unexpected', 'flaky', 'skipped'].map(key => {
    const value = report.stats?.[key];
    if (!Number.isSafeInteger(value) || value < 0)
      throw new Error(`Invalid browser result count: ${key}`);
    return [key, value];
  }),
);

const text = `## Browser test results\n\nPassed: ${counts.expected}; failed: ${counts.unexpected}; flaky: ${counts.flaky}; skipped: ${counts.skipped}.\n\nSkipped tests are not verified. The default run does not qualify actual on-device model inference, native apps, physical devices or real card issuer inputs. See the JSON artifact for individual test results and separate model/native reports for those checks.\n`;

console.log(text);

if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, text);
