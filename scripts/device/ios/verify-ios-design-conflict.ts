import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';

const output = 'reports/ios-design-conflict-persistence.json';

const evidence: Record<string, unknown> = {
  createdAt: new Date().toISOString(),
  sourceReport: 'reports/ios-design-conflict-eval.json',
  provenance:
    'Actual iOS simulator UI/native HTTP, synthetic dashboard and two remote updates through real API; no generation model or physical device claim',
};

const hash = async (path: string) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');

try {
  const r = JSON.parse(await readFile('reports/ios-design-conflict-eval.json', 'utf8'));
  Object.assign(evidence, { dbPath: r.dbPath, resultPath: r.resultPath });

  assert.equal(r.requiredMethod, 'testDesignConflict');
  assert.equal(r.sourceSha256, await hash('ios/App/SpeelyUITests/SpeelyUITests.swift'));
  assert.equal(
    r.nativeHttpSha256,
    await hash('node_modules/@capacitor/ios/Capacitor/Capacitor/Plugins/HttpRequestHandler.swift'),
  );
  assert.equal(r.patchScriptSha256, await hash('scripts/build/patch-native.mjs'));

  evidence.webSource = await verifyRecordedWebBuildEvidence(r.webBuildEvidence);

  type Node = { nodeIdentifier?: string; result?: string; children?: Node[] };
  const flatten = (nodes: Node[]): Node[] =>
    nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);

  assert.equal(
    flatten(r.testNodes).find(n => n.nodeIdentifier === 'SpeelyUITests/testDesignConflict()')
      ?.result,
    'Passed',
  );

  const f = r.designConflictFixture;
  assert.equal(f.remoteWrites, 2);
  assert.deepEqual(f.appStatuses, [409, 409, 200]);
  assert.deepEqual(f.errors, []);

  const db = new DatabaseSync(r.dbPath, { readOnly: true });

  try {
    const rows = db.prepare('SELECT * FROM dashboards').all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, f.documentId);
    assert.equal(rows[0].user_id, f.ownerId);
    assert.equal(rows[0].group_id, f.groupId);
    assert.equal(rows[0].revision, 4);

    assert.deepEqual(JSON.parse(String(rows[0].payload)), {
      ...f.document,
      theme: 'sage',
      font: 'hand',
    });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM transactions').get()!.count, 0);

    Object.assign(evidence, {
      passed: true,
      dashboardCount: 1,
      revision: 4,
      theme: 'sage',
      font: 'hand',
      appStatuses: f.appStatuses,
    });
  } finally {
    db.close();
  }

  await writeFile(output, JSON.stringify(evidence, null, 2) + '\n');
  console.log(evidence);
} catch (error) {
  await writeFile(
    output,
    JSON.stringify({ ...evidence, passed: false, error: String(error) }, null, 2) + '\n',
  );
  throw error;
}
