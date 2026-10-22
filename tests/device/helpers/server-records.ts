import type { TestInfo } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import {
  parseServerLogLines,
  selectTestRecords,
  createdIdsAnnotation,
  summarizeTestRecords,
  webTraceIdsAnnotation,
  type TestWindow,
} from '../../../scripts/device/run-log-records';
import { deviceRunFilePath, deviceServerLogPaths } from './device-settings';
import { accountAndLedgerIds } from './test-ledger';

// A request's record is written when its response finishes, which can be just after the test saw the response.
const serverLogSettleMs = 500;

async function readLogIfPresent(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    // A run that never started an isolated server has no log for it.
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return '';
    throw error;
  }
}

/** The account and ledger ids in every ledger of the run: the suite's, and the ones its isolated servers use. */
export function runLedgerIds(databasePath: string): Set<string> {
  const ledgers = [
    databasePath,
    deviceRunFilePath(databasePath, 'statements'),
    deviceRunFilePath(databasePath, 'restored'),
  ];
  return new Set(ledgers.flatMap(accountAndLedgerIds));
}

export type ServerRecordsRequest = {
  databasePath: string;
  window: TestWindow;
  traceIds: ReadonlyArray<string>;
  /** The run's account and ledger ids when the test started; what is new afterwards is what the test created. */
  idsBefore: ReadonlySet<string>;
};

/** Attach the run's server records that belong to this test, as a file under test-results like the phone's screen. */
export async function attachServerRecords(
  testInfo: TestInfo,
  { databasePath, window, traceIds, idsBefore }: ServerRecordsRequest,
): Promise<void> {
  await delay(serverLogSettleMs);
  const idsAfter = runLedgerIds(databasePath);
  const createdIds = [...idsAfter].filter(id => !idsBefore.has(id));
  const logs = await Promise.all(deviceServerLogPaths(databasePath).map(readLogIfPresent));
  // A phone-only test may use an account an earlier test of the run created; every id the run's ledgers hold is the run's.
  const records = selectTestRecords(logs.flatMap(parseServerLogLines), {
    window,
    traceIds,
    runCreatedIds: [...new Set([...idsBefore, ...idsAfter])],
  });

  const path = testInfo.outputPath('server-records.jsonl');
  await writeFile(path, records.map(record => `${JSON.stringify(record.record)}\n`).join(''));
  await testInfo.attach('server-records', { path, contentType: 'application/x-ndjson' });

  const summary = summarizeTestRecords(records);
  testInfo.annotations.push({
    type: 'server-records',
    description: `${summary.recordCount} records, ${summary.status5xxCount} 5xx, ${summary.serverErrorCount} server.error, ${summary.rejectedCount} log.rejected, ${summary.linkedIdCount} account/ledger ids`,
  });
  if (traceIds.length > 0)
    testInfo.annotations.push({ type: webTraceIdsAnnotation, description: traceIds.join(' ') });
  if (createdIds.length > 0)
    testInfo.annotations.push({ type: createdIdsAnnotation, description: createdIds.join(' ') });
}
