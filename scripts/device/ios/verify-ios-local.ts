import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { jevModel } from '../../../domain/jev-model';
import { suiteReportPaths } from './ios-suite-report';

const { sourceReport, output } = suiteReportPaths(process.argv);

const evidence: Record<string, unknown> = {
  createdAt: new Date().toISOString(),
  sourceReport,
};

try {
  const report = JSON.parse(await readFile(sourceReport, 'utf8'));
  Object.assign(evidence, {
    resultPath: report.resultPath,
    dbPath: report.dbPath,
    categoryProvider: report.categoryProvider,
  });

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
      node => node.nodeIdentifier === 'SpeelyUITests/testAccountManualAndPastedText()',
    )?.result,
    'Passed',
  );
  assert.equal(report.categoryProvider, `synthetic-${jevModel}`);
  const db = new DatabaseSync(report.dbPath, { readOnly: true });

  try {
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM users WHERE name=?').get('iOS Tester')?.count,
      1,
    );

    const rows = db
      .prepare('SELECT payload FROM transactions')
      .all()
      .map(row => JSON.parse(String(row.payload)));
    assert.equal(rows.length, 2);

    assert.equal(rows.find(row => row.merchant === 'IOSMODELCAFE')?.amount, 9000);
    assert.equal(rows.find(row => row.merchant === 'IOS TEST CAFE')?.amount, 6500);

    await writeFile(
      output,
      JSON.stringify(
        {
          ...evidence,
          passed: true,
          verified: [
            `pasted synthetic card text read through the isolated API, answered by the synthetic ${jevModel}`,
            'manual 6500 and Jev-read 9000 persisted after restart',
          ],
          scope:
            'Synthetic iOS simulator test; Jev answered by the synthetic Jev on the same machine; not physical device or issuer qualification',
        },
        null,
        2,
      ) + '\n',
    );

    console.log('iOS manual entry, Jev reading and persistence verification passed.');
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
