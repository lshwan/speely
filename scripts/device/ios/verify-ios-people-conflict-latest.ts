import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';

const evidence: Record<string, unknown> = {
  createdAt: new Date().toISOString(),
  sourceReport: 'reports/ios-people-conflict-latest-eval.json',
  provenance:
    'Actual iOS simulator UI and native HTTP; one remote write via API, forwarded app responses, independent SQLite; synthetic fixtures, no model inference or physical device',
};

try {
  const r = JSON.parse(await readFile('reports/ios-people-conflict-latest-eval.json', 'utf8'));
  Object.assign(evidence, { dbPath: r.dbPath, resultPath: r.resultPath });

  assert.equal(r.requiredMethod, 'testPeopleConflictLatest');
  assert.equal(
    r.sourceSha256,
    createHash('sha256')
      .update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift'))
      .digest('hex'),
  );

  assert.equal(
    r.nativeHttpSha256,
    createHash('sha256')
      .update(
        await readFile(
          'node_modules/@capacitor/ios/Capacitor/Capacitor/Plugins/HttpRequestHandler.swift',
        ),
      )
      .digest('hex'),
  );
  assert.equal(
    r.patchScriptSha256,
    createHash('sha256')
      .update(await readFile('scripts/build/patch-native.mjs'))
      .digest('hex'),
  );
  assert.equal(r.conflictFixture.mode, 'people');
  evidence.webSource = await verifyRecordedWebBuildEvidence(r.webBuildEvidence);

  type Node = { nodeIdentifier?: string; result?: string; children?: Node[] };
  const flatten = (nodes: Node[]): Node[] =>
    nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);

  assert.equal(
    flatten(r.testNodes).find(n => n.nodeIdentifier === 'SpeelyUITests/testPeopleConflictLatest()')
      ?.result,
    'Passed',
  );

  const f = r.conflictFixture;
  assert.equal(f.remoteWrites, 1);
  assert.deepEqual(f.appStatuses, [409]);
  assert.deepEqual(f.errors, []);

  const db = new DatabaseSync(r.dbPath, { readOnly: true });

  try {
    const rows = db.prepare('SELECT * FROM transactions').all();
    assert.equal(rows.length, 3);

    for (const row of rows) {
      assert.equal(row.owner_id, f.ownerId);
      assert.equal(row.group_id, f.groupId);
    }

    const row = rows.find(row => row.id === f.transactionId)!;
    assert.ok(row);
    assert.equal(row.revision, 2);

    const original = JSON.parse(String(row.payload));
    assert.equal(original.category, '카페');
    assert.equal(original.payerId, null);
    assert.equal(original.consumerId, f.ownerId);
    assert.equal(original.amount, 9000);

    const payloads = rows.map(row => JSON.parse(String(row.payload)));
    const refund = payloads.find(row => row.refundOf === f.transactionId);
    assert.equal(refund.amount, 1000);
    assert.equal(refund.kind, 'refund');

    const other = payloads.find(row => row.merchant === 'IOS OTHER CAFE');
    assert.equal(other.amount, 3000);
    assert.equal(other.category, '카페');

    const net = payloads.reduce(
      (sum, row) => sum + (row.kind === 'refund' ? -row.amount : row.amount),
      0,
    );
    assert.equal(net, 11000);

    Object.assign(evidence, {
      passed: true,
      transactionCount: 3,
      revision: 2,
      category: '카페',
      netKrw: net,
      appStatuses: f.appStatuses,
    });
  } finally {
    db.close();
  }

  await writeFile(
    'reports/ios-people-conflict-latest-persistence.json',
    JSON.stringify(evidence, null, 2) + '\n',
  );
  console.log(evidence);
} catch (error) {
  await writeFile(
    'reports/ios-people-conflict-latest-persistence.json',
    JSON.stringify({ ...evidence, passed: false, error: String(error) }, null, 2) + '\n',
  );
  throw error;
}
