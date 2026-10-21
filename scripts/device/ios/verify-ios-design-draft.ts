import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';

const evidence: Record<string, unknown> = {
  createdAt: new Date().toISOString(),
  sourceReport: 'reports/ios-design-draft-eval.json',
  provenance:
    'Actual iOS simulator UI and process restart, independent SQLite and recorded web source checks. Synthetic account; no model inference or physical-device qualification.',
};

try {
  const r = JSON.parse(await readFile('reports/ios-design-draft-eval.json', 'utf8'));
  Object.assign(evidence, { resultPath: r.resultPath, dbPath: r.dbPath });

  assert.equal(r.requiredMethod, 'testDesignDraftRestart');
  assert.equal(
    r.sourceSha256,
    createHash('sha256')
      .update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift'))
      .digest('hex'),
  );

  evidence.webSource = await verifyRecordedWebBuildEvidence(r.webBuildEvidence);

  type Node = { nodeIdentifier?: string; result?: string; children?: Node[] };
  const flatten = (nodes: Node[]): Node[] =>
    nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);

  assert.equal(
    flatten(r.testNodes).find(n => n.nodeIdentifier === 'SpeelyUITests/testDesignDraftRestart()')
      ?.result,
    'Passed',
  );

  const db = new DatabaseSync(r.dbPath, { readOnly: true });

  try {
    const users = db.prepare('SELECT id FROM users WHERE name=?').all('iOS Design Draft Tester');
    assert.equal(users.length, 1);

    const rows = db.prepare('SELECT * FROM dashboards').all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].user_id, users[0].id);
    assert.equal(rows[0].revision, 1);

    const document = JSON.parse(String(rows[0].payload));
    assert.equal(document.theme, 'peach');
    assert.equal(document.font, 'hand');
    assert.equal(document.title, '우리의 소비 다이어리');
    assert.ok(document.widgets.length > 0);

    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM transactions').get()!.count, 0);
    Object.assign(evidence, {
      dashboardCount: 1,
      revision: 1,
      theme: 'peach',
      font: 'hand',
      transactions: 0,
      passed: true,
    });
  } finally {
    db.close();
  }

  await writeFile(
    'reports/ios-design-draft-persistence.json',
    JSON.stringify(evidence, null, 2) + '\n',
  );
  console.log(evidence);
} catch (error) {
  await writeFile(
    'reports/ios-design-draft-persistence.json',
    JSON.stringify({ ...evidence, passed: false, error: String(error) }, null, 2) + '\n',
  );
  throw error;
}
