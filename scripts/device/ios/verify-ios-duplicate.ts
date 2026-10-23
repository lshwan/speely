import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';
import { suiteReportPaths } from './ios-suite-report';

const { sourceReport, output } = suiteReportPaths(process.argv);

const evidence: Record<string, unknown> = {
  createdAt: new Date().toISOString(),
  sourceReport,
  provenance:
    'Actual iOS simulator UI: three same-day 6,000원 manual records, the second linked to the first and the third kept separate in the duplicate review; independent SQLite. Synthetic account; not a physical device.',
};

type TestNode = { nodeIdentifier?: string; result?: string; children?: TestNode[] };

const testNodeSchema: z.ZodType<TestNode> = z.lazy(() =>
  z.object({
    nodeIdentifier: z.string().optional(),
    result: z.string().optional(),
    children: z.array(testNodeSchema).optional(),
  }),
);

const reportSchema = z.object({
  requiredMethod: z.string(),
  sourceSha256: z.string(),
  webBuildEvidence: z.unknown(),
  resultPath: z.string(),
  dbPath: z.string(),
  testNodes: z.array(testNodeSchema),
  httpTrace: z.array(
    z.object({
      stage: z.string(),
      method: z.string(),
      route: z.string(),
      status: z.number().optional(),
    }),
  ),
});

const payloadSchema = z.object({ merchant: z.string(), amount: z.number() });

const flatten = (nodes: TestNode[]): TestNode[] =>
  nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);

try {
  const report = reportSchema.parse(JSON.parse(await readFile(sourceReport, 'utf8')));
  Object.assign(evidence, { resultPath: report.resultPath, dbPath: report.dbPath });
  assert.equal(report.requiredMethod, 'testDuplicatePaymentReview');
  assert.equal(
    report.sourceSha256,
    createHash('sha256')
      .update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift'))
      .digest('hex'),
  );
  evidence.webSource = await verifyRecordedWebBuildEvidence(report.webBuildEvidence);
  assert.equal(
    flatten(report.testNodes).find(
      node => node.nodeIdentifier === 'SpeelyUITests/testDuplicatePaymentReview()',
    )?.result,
    'Passed',
  );

  const saves = report.httpTrace.filter(
    event =>
      event.stage === 'response' &&
      event.method === 'POST' &&
      event.route === '/api/groups/:groupId/transactions',
  );
  assert.deepEqual(
    saves.map(event => event.status),
    [200, 409, 200, 409, 200],
    'one plain save, then a held duplicate and its resolved save, twice',
  );

  const db = new DatabaseSync(report.dbPath, { readOnly: true });
  try {
    const users = db.prepare('SELECT id FROM users WHERE name=?').all('iOS Duplicate Tester');
    assert.equal(users.length, 1);
    const payloads = db
      .prepare('SELECT payload FROM transactions WHERE owner_id=?')
      .all(users[0]?.id)
      .map(row => payloadSchema.parse(JSON.parse(String(row.payload))));
    assert.deepEqual(
      payloads
        .map(payload => `${payload.merchant}:${payload.amount}`)
        .sort((left, right) => left.localeCompare(right)),
      ['IOS DUP KIMBAP TWO:6000', 'IOS DUP KIMBAP:6000'].sort((left, right) =>
        left.localeCompare(right),
      ),
      'the linked duplicate adds no row; the separate payment does',
    );
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    Object.assign(evidence, { passed: true, transactionCount: 2, netKrw: 12000 });
  } finally {
    db.close();
  }

  await writeFile(output, JSON.stringify(evidence, null, 2) + '\n');
} catch (error) {
  await writeFile(
    output,
    JSON.stringify({ ...evidence, passed: false, error: String(error) }, null, 2) + '\n',
  );
  throw error;
}
