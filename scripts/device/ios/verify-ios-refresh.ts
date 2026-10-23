import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { suiteReportPaths } from './ios-suite-report';

const { sourceReport, output } = suiteReportPaths(process.argv);

const evidence: Record<string, unknown> = {
  createdAt: new Date().toISOString(),
  sourceReport,
};

try {
  const report = JSON.parse(await readFile(sourceReport, 'utf8'));
  Object.assign(evidence, { resultPath: report.resultPath, dbPath: report.dbPath });

  type Node = { nodeIdentifier?: string; result?: string; children?: Node[] };
  const flatten = (nodes: Node[]): Node[] =>
    nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);

  assert.equal(
    report.sourceSha256,
    createHash('sha256')
      .update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift'))
      .digest('hex'),
  );
  assert.equal(
    flatten(report.testNodes).find(
      n => n.nodeIdentifier === 'SpeelyUITests/testImportRefreshRecovery()',
    )?.result,
    'Passed',
  );
  await verifyRecordedWebBuildEvidence(report.webBuildEvidence);
  assert.equal(report.transportFault.failedStartupReads, 1);
  const db = new DatabaseSync(report.dbPath, { readOnly: true });

  try {
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM users WHERE name=?').get('iOS Refresh Tester')!
        .count,
      1,
    );

    assert.equal(report.transportFault.failedReads, 1);
    assert.equal(report.transportFault.importWrites, 1);

    const rows = db
      .prepare('SELECT payload FROM transactions')
      .all()
      .map(row => JSON.parse(String(row.payload)));
    assert.equal(rows.length, 1);

    assert.equal(rows[0].merchant, 'IOS REFRESH CAFE');
    assert.equal(rows[0].amount, 7300);

    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    const designs = db.prepare('SELECT payload FROM dashboards').all();
    assert.equal(designs.length, 1);

    const design = JSON.parse(String(designs[0].payload));
    assert.equal(design.theme, 'sage');
    assert.equal(design.font, 'hand');

    await writeFile(
      output,
      JSON.stringify(
        {
          ...evidence,
          passed: true,
          verified: [
            'one committed import, one refresh failure and one startup failure',
            'native read-only retries and restart with unknown totals hidden',
            'one exact 7300 expense and saved sage/hand design persisted',
            'current web build and XCTest source match; foreign keys valid',
          ],
        },
        null,
        2,
      ) + '\n',
    );

    console.log('iOS read-only refresh recovery verification passed.');
  } finally {
    db.close();
  }
} catch (error) {
  await writeFile(
    output,
    JSON.stringify({ ...evidence, passed: false, error: String(error) }, null, 2) + '\n',
  );
  throw error;
}
