import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';

const sourceReport = 'reports/ios-session-restart-eval.json',
  output = 'reports/ios-session-restart-persistence.json';

const evidence: Record<string, unknown> = {
  createdAt: new Date().toISOString(),
  sourceReport,
  provenance:
    'Eight actual iOS simulator process restarts with parallel application reads and a synthetic 7300 transaction; source fingerprints, HTTP trace and independent SQLite. No physical device or high-volume load claim.',
};

const hash = async (path: string) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');

try {
  const r = JSON.parse(await readFile(sourceReport, 'utf8'));
  Object.assign(evidence, { resultPath: r.resultPath, dbPath: r.dbPath });

  assert.equal(r.requiredMethod, 'testSessionRepeatedRestart');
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
    flatten(r.testNodes).find(
      n => n.nodeIdentifier === 'SpeelyUITests/testSessionRepeatedRestart()',
    )?.result,
    'Passed',
  );

  const responses = r.httpTrace.filter((x: any) => x.stage === 'response'),
    counts: Record<string, number> = {};

  for (const resource of ['transactions', 'dashboards', 'members', 'categories']) {
    const reads = responses.filter(
      (x: any) => x.method === 'GET' && x.route === `/api/groups/:groupId/${resource}`,
    );

    assert.ok(reads.length >= 9, `${resource}: need initial load and eight restarts`);
    assert.ok(
      reads.every((x: any) => x.status === 200),
      `${resource}: authenticated read failed`,
    );
    counts[resource] = reads.length;
  }

  const imports = responses.filter(
    (x: any) => x.method === 'POST' && x.route === '/api/groups/:groupId/transactions',
  );
  assert.equal(imports.length, 1);
  assert.equal(imports[0].status, 200);

  const db = new DatabaseSync(r.dbPath, { readOnly: true });

  try {
    const users = db.prepare('SELECT id FROM users WHERE name=?').all('iOS Session Tester');
    assert.equal(users.length, 1);

    const rows = db.prepare('SELECT * FROM transactions').all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].owner_id, users[0].id);
    assert.equal(rows[0].revision, 1);

    const value = JSON.parse(String(rows[0].payload));
    assert.equal(value.merchant, 'IOS SESSION CAFE');
    assert.equal(value.amount, 7300);
    assert.equal(value.kind, 'purchase');

    assert.ok(
      db
        .prepare('SELECT 1 FROM members WHERE user_id=? AND group_id=?')
        .get(users[0].id, rows[0].group_id),
    );

    const sessions = db.prepare('SELECT user_id FROM sessions').all();
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].user_id, users[0].id);

    Object.assign(evidence, {
      passed: true,
      restarts: 8,
      authenticatedReads: counts,
      transactionCount: 1,
      netKrw: 7300,
      sessions: 1,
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
