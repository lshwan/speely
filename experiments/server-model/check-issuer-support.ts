// Checks every `real` issuer status against the extraction eval reports that back it.
// npx tsx experiments/server-model/check-issuer-support.ts --report <report.json> [--report …]
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { issuerSupport } from '../../domain/extraction/issuer-support';
import { checkRealCells, extractionReportSchema } from './issuer-evidence';

const { values: options } = parseArgs({
  options: { report: { type: 'string', multiple: true, default: [] } },
});

const reports = await Promise.all(
  options.report.map(async path =>
    extractionReportSchema.parse(JSON.parse(await readFile(path, 'utf8'))),
  ),
);
const findings = checkRealCells(issuerSupport, reports);
console.log(JSON.stringify({ reports: reports.length, findings }));
if (findings.length) process.exitCode = 1;
