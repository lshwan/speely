import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';
import { jevModel } from '../../../domain/jev-model';
import { suiteSimulatorName } from './ios-simulator';
import { suiteReportPaths } from './ios-suite-report';

const { sourceReport, output } = suiteReportPaths(process.argv);

await writeFile(output, JSON.stringify({ passed: false, status: 'running' }) + '\n');

try {
  const report = JSON.parse(await readFile(sourceReport, 'utf8'));
  type Node = { nodeIdentifier?: string; result?: string; children?: Node[] };
  const flatten = (nodes: Node[]): Node[] =>
    nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);
  assert.equal(
    flatten(report.testNodes).find(
      node => node.nodeIdentifier === 'SpeelyUITests/testNativeMissingYear()',
    )?.result,
    'Passed',
  );
  assert.equal(
    report.sourceSha256,
    createHash('sha256')
      .update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift'))
      .digest('hex'),
  );
  await verifyRecordedWebBuildEvidence(report.webBuildEvidence);
  assert.equal(report.categoryProvider, `synthetic-${jevModel}`);
  const db = new DatabaseSync(report.dbPath, { readOnly: true });

  try {
    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM users WHERE name=?').get('iOS Missing Year Tester')?.n,
      1,
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transactions').get()?.n, 0);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }

  assert.equal(report.simulator.name, suiteSimulatorName);

  await writeFile(
    output,
    JSON.stringify(
      {
        passed: true,
        createdAt: new Date().toISOString(),
        resultPath: report.resultPath,
        dbPath: report.dbPath,
        categoryProvider: report.categoryProvider,
        verified: [
          'current XCTest and web sources',
          `card text read through the isolated API, answered by the synthetic ${jevModel}`,
          'review date empty; merchant and amount retained; submit stays in review',
          'no persisted transaction; foreign keys valid',
        ],
        scope:
          'Synthetic iOS simulator test; Jev answered by the synthetic Jev on the same machine; not physical device or issuer qualification',
      },
      null,
      2,
    ) + '\n',
  );

  console.log('iOS missing-year review and zero-write verification passed');
} catch (error) {
  await writeFile(output, JSON.stringify({ passed: false, error: String(error) }) + '\n');
  throw error;
}
