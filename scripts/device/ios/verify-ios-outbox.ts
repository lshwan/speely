import { readFile, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { suiteReportPaths } from './ios-suite-report';

const { sourceReport, output } = suiteReportPaths(process.argv);

const report = JSON.parse(await readFile(sourceReport, 'utf8'));

type TestNode = { nodeIdentifier?: string; result?: string; children?: TestNode[] };

const flatten = (nodes: TestNode[]): TestNode[] =>
  nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);

assert.equal(
  flatten(report.testNodes).find(
    node => node.nodeIdentifier === 'SpeelyUITests/testImportOutboxRestart()',
  )?.result,
  'Passed',
);

assert.ok(report.transportFault.droppedResponses >= 1);

assert.equal(report.transportFault.resumed, true);

const db = new DatabaseSync(report.dbPath, { readOnly: true });

try {
  assert.equal(
    db.prepare('SELECT COUNT(*) AS count FROM users WHERE name=?').get('iOS Outbox Tester')!.count,
    1,
  );

  const transactions = db.prepare('SELECT payload FROM transactions').all();
  assert.equal(transactions.length, 1);

  const transaction = JSON.parse(String(transactions[0].payload));
  assert.equal(transaction.amount, 7300);
  assert.equal(transaction.merchant, 'IOS OUTBOX CAFE');

  await writeFile(
    output,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        sourceReport,
        resultPath: report.resultPath,
        passed: true,
        verified: [
          'real API committed before dropped response',
          'app terminated and relaunched',
          'persisted request recovered and retried',
          'exactly one 7300 transaction in real SQLite',
          'pending request cleared in UI',
        ],
      },
      null,
      2,
    ) + '\n',
  );

  console.log('iOS outbox persistence verification passed.');
} finally {
  db.close();
}
