import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { suiteReportPaths } from './ios-suite-report';

const { sourceReport, output } = suiteReportPaths(process.argv);

const evidence: Record<string, unknown> = {
  createdAt: new Date().toISOString(),
  sourceReport,
  provenance:
    'Independent read-only SQLite check tied to current passing iOS XCTest; synthetic accounts and manual transactions, no LLM or physical device',
};

try {
  const report = JSON.parse(await readFile(sourceReport, 'utf8'));
  Object.assign(evidence, { resultPath: report.resultPath, dbPath: report.dbPath });
  type TestNode = { nodeIdentifier?: string; result?: string; children?: TestNode[] };
  const flatten = (nodes: TestNode[]): TestNode[] =>
    nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);
  assert.equal(report.requiredMethod, 'testTransactionPeople');
  assert.equal(
    report.sourceSha256,
    createHash('sha256')
      .update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift'))
      .digest('hex'),
  );
  assert.equal(
    flatten(report.testNodes).find(
      node => node.nodeIdentifier === 'SpeelyUITests/testTransactionPeople()',
    )?.result,
    'Passed',
  );
  const { ownerId, spouseId, groupId } = report.peopleFixture;
  assert.notEqual(ownerId, spouseId);
  const db = new DatabaseSync(report.dbPath, { readOnly: true });

  try {
    assert.equal(
      db.prepare('SELECT name FROM users WHERE id=?').get(ownerId)?.name,
      'iOS People Tester',
    );
    assert.equal(
      db.prepare('SELECT name FROM users WHERE id=?').get(spouseId)?.name,
      'iOS Partner',
    );
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM members WHERE group_id=?').get(groupId)?.count,
      2,
    );

    // The documented contract resolves linked refunds from the current purchase,
    // not the historical people snapshot inside the refund's input payload.
    // Independently join SQLite records instead of calling the app's decoder.
    const rows = db
      .prepare(
        `SELECT t.id,t.owner_id,t.payload,
      CASE WHEN p.id IS NOT NULL THEN json_extract(p.payload,'$.consumerId') ELSE json_extract(t.payload,'$.consumerId') END AS effective_consumer,
      CASE WHEN p.id IS NOT NULL THEN json_extract(p.payload,'$.payerId') ELSE json_extract(t.payload,'$.payerId') END AS effective_payer
      FROM transactions t LEFT JOIN transactions p ON p.id=json_extract(t.payload,'$.refundOf')
        AND p.group_id=t.group_id AND p.owner_id=t.owner_id AND json_extract(p.payload,'$.kind')='purchase'
      WHERE t.group_id=?`,
      )
      .all(groupId)
      .map(row => ({
        ...JSON.parse(String(row.payload)),
        id: String(row.id),
        ownerId: String(row.owner_id),
        consumerId: row.effective_consumer,
        payerId: row.effective_payer,
      }));

    assert.equal(rows.length, 3);

    const cafe = rows.find(row => row.merchant === 'IOS PEOPLE CAFE'),
      other = rows.find(row => row.merchant === 'IOS OTHER CARD'),
      refund = rows.find(row => row.merchant === 'IOS PEOPLE REFUND');

    assert.ok(cafe && other && refund);

    assert.equal(cafe.amount, 9000);
    assert.equal(cafe.kind, 'purchase');
    assert.equal(cafe.payerId, ownerId);

    assert.equal(other.amount, 6000);
    assert.equal(other.kind, 'purchase');
    assert.equal(other.payerId, spouseId);

    assert.equal(refund.amount, 1000);
    assert.equal(refund.kind, 'refund');
    assert.equal(refund.refundOf, cafe.id);
    assert.equal(refund.payerId, ownerId);

    for (const row of rows) {
      assert.equal(row.ownerId, ownerId);
      assert.equal(row.consumerId, ownerId);
      assert.equal(row.classification, 'confirmed');
    }

    const net = (selected: typeof rows) =>
      selected.reduce((sum, row) => sum + (row.kind === 'refund' ? -row.amount : row.amount), 0);
    assert.equal(net(rows), 14000);
    assert.equal(net(rows.filter(row => row.consumerId === spouseId)), 0);
    assert.equal(net(rows.filter(row => row.payerId === ownerId)), 8000);
    assert.equal(net(rows.filter(row => row.payerId === spouseId)), 6000);
    const dashboards = db
      .prepare('SELECT payload FROM dashboards WHERE user_id=? AND group_id=?')
      .all(ownerId, groupId);
    assert.equal(dashboards.length, 1);

    const doc = JSON.parse(String(dashboards[0].payload));
    const total = doc.widgets.find((widget: { kind: string }) => widget.kind === 'total');

    assert.equal(total.query.payerId, ownerId);
    assert.equal(total.query.consumerId, null);
    assert.equal(total.query.ownerId, null);
    assert.equal(total.query.period, 'this-month');

    Object.assign(evidence, {
      passed: true,
      ledgerRows: 3,
      allNet: 14000,
      ownerCardNet: 8000,
      spouseCardNet: 6000,
      spouseConsumerNetAfterCorrection: 0,
      verified: [
        'current XCTest passed',
        'three UI-entered confirmed transactions',
        'independent SQL join resolves linked refund to current purchase people',
        'recorder and card owners preserved',
        'saved card-owner filter after native process restart',
      ],
    });
  } finally {
    db.close();
  }
} catch (error) {
  evidence.passed = false;
  evidence.error = String(error);
  process.exitCode = 1;
}

await writeFile(output, JSON.stringify(evidence, null, 2) + '\n');

console.log(evidence);
