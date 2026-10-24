// Whether a blind session's findings let the release through (docs/process/exploratory-sessions.md, Triage):
//   npx tsx scripts/device/exploratory/check-triage.ts [reports/exploratory/<session>]
// Without an argument it checks the latest staging run's session. Exits 0 only when the session passed and every
// finding in summary.json has an entry in triage.json with a verdict and a note, none of them a confirmed defect.
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import {
  readTriage,
  stagingBlindSessionPointer,
  stagingBlindSessionSchema,
  triageFile,
  triageStatus,
} from './session-triage';

const repoRoot = resolve(import.meta.dirname, '../../..');

const summarySchema = z.looseObject({
  passed: z.boolean(),
  findings: z.array(z.looseObject({ title: z.string() })),
});

async function reportDirectoryFromPointer(): Promise<string> {
  const pointerPath = join(repoRoot, stagingBlindSessionPointer);
  try {
    return stagingBlindSessionSchema.parse(JSON.parse(await readFile(pointerPath, 'utf8')))
      .reportDirectory;
  } catch (error) {
    throw new Error(
      `No staging blind session recorded at ${pointerPath}; name a report directory`,
      {
        cause: error,
      },
    );
  }
}

const reportDirectory = resolve(repoRoot, process.argv[2] ?? (await reportDirectoryFromPointer()));

const { passed, findings } = summarySchema.parse(
  JSON.parse(await readFile(join(reportDirectory, 'summary.json'), 'utf8')),
);

const status = triageStatus(
  await readTriage(reportDirectory),
  findings.map(finding => finding.title),
);

const lines = [
  passed
    ? `The blind session in ${reportDirectory} passed its oracles.`
    : `The blind session in ${reportDirectory} FAILED (see summary.json): the release is not promotable.`,
  ...(status.type === 'blocked'
    ? [
        ...status.untriaged.map(title => `untriaged: ${title}`),
        ...status.confirmed.map(title => `confirmed defect: ${title}`),
        ...status.missing.map(title => `missing from ${triageFile}: ${title}`),
        ...status.unexpected.map(title => `not a finding of this session: ${title}`),
        `NOT promotable until every finding in ${join(reportDirectory, triageFile)} is triaged with a note and no confirmed defect is left.`,
      ]
    : ['Every finding is triaged and none is a confirmed defect.']),
];

process.stdout.write(`${lines.join('\n')}\n`);

process.exitCode = passed && status.type === 'clear' ? 0 : 1;
