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
      n => n.nodeIdentifier === 'SpeelyUITests/testManualDraftRestart()',
    )?.result,
    'Passed',
  );
  const db = new DatabaseSync(report.dbPath, { readOnly: true });

  try {
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM users WHERE name=?').get('iOS Draft Tester')!.count,
      1,
    );

    const rows = db
      .prepare('SELECT payload FROM transactions')
      .all()
      .map(row => JSON.parse(String(row.payload)));
    assert.equal(rows.length, 1);

    assert.equal(rows[0].merchant, 'IOS DRAFT CAFE');
    assert.equal(rows[0].amount, 9100);

    await writeFile(
      output,
      JSON.stringify(
        {
          ...evidence,
          passed: true,
          verified: [
            'native manual draft save and process restart restore',
            'committed draft removed after second process restart',
            'one exact 9100 expense persisted',
          ],
        },
        null,
        2,
      ) + '\n',
    );

    console.log('iOS manual draft restart verification passed.');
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
