import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { jevModel } from '../../../domain/jev-model';

const reportPath = 'reports/ios-local-verification.json';

const evidence: Record<string, unknown> = {
  createdAt: new Date().toISOString(),
  sourceReport: 'reports/ios-eval.json',
};

try {
  const report = JSON.parse(await readFile('reports/ios-eval.json', 'utf8'));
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
      node => node.nodeIdentifier === 'SpeelyUITests/testAccountManualAndLocalModel()',
    )?.result,
    'Passed',
  );
  assert.equal(report.categoryProvider, `real-${jevModel}`);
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
      reportPath,
      JSON.stringify(
        {
          ...evidence,
          passed: true,
          verified: [
            `pasted synthetic card text read by ${jevModel} through the isolated API`,
            'manual 6500 and Jev-read 9000 persisted after restart',
          ],
          scope:
            'Synthetic iOS simulator test; Jev answers not independently captured; not physical device or issuer qualification',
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
    reportPath,
    JSON.stringify({ ...evidence, passed: false, error: String(error) }, null, 2) + '\n',
  );
  throw error;
}
