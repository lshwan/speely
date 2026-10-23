import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { suiteReportPaths } from './ios-suite-report';

const { sourceReport, output } = suiteReportPaths(process.argv);

const evidence: Record<string, unknown> = { createdAt: new Date().toISOString(), sourceReport };

try {
  const report = JSON.parse(await readFile(sourceReport, 'utf8'));
  Object.assign(evidence, { resultPath: report.resultPath, dbPath: report.dbPath });

  type TestNode = { nodeIdentifier?: string; result?: string; children?: TestNode[] };
  const flatten = (nodes: TestNode[]): TestNode[] =>
    nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);
  assert.equal(report.requiredMethod, 'testSharedCategories');
  assert.equal(
    report.sourceSha256,
    createHash('sha256')
      .update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift'))
      .digest('hex'),
  );
  assert.equal(
    flatten(report.testNodes).find(n => n.nodeIdentifier === 'SpeelyUITests/testSharedCategories()')
      ?.result,
    'Passed',
  );
  const db = new DatabaseSync(report.dbPath, { readOnly: true });

  try {
    const users = db.prepare('SELECT id FROM users WHERE name=?').all('iOS Category Tester');
    assert.equal(users.length, 1);

    const categories = db.prepare('SELECT * FROM group_categories').all();
    assert.equal(categories.length, 1);

    const category = categories[0];
    assert.equal(category.name, 'IOS SCHOOL');
    assert.equal(category.base_category, '식비');
    assert.equal(category.revision, 3);
    assert.equal(category.archived, 1);

    const rows = db.prepare('SELECT payload FROM transactions').all();
    assert.equal(rows.length, 1);

    const row = JSON.parse(String(rows[0].payload));
    assert.equal(row.amount, 6500);
    assert.equal(row.merchant, 'IOS CATEGORY SHOP');
    assert.equal(row.category, '식비');
    assert.equal(row.groupCategoryId, category.id);
    assert.equal(row.classification, 'confirmed');

    const dashboards = db
      .prepare('SELECT payload,group_id FROM dashboards WHERE user_id=?')
      .all(String(users[0].id));
    assert.equal(dashboards.length, 1);
    assert.equal(dashboards[0].group_id, category.group_id);

    const doc = JSON.parse(String(dashboards[0].payload));
    const query = doc.widgets[0].query;

    assert.equal(query.groupCategoryId, category.id);
    assert.equal(query.category, '식비');
    assert.equal(query.period, 'this-month');
    assert.equal(query.ownerId, null);
    assert.equal(query.payerId ?? null, null);
    assert.equal(query.consumerId ?? null, null);

    await writeFile(
      output,
      JSON.stringify(
        {
          ...evidence,
          passed: true,
          verified: [
            'current XCTest passed',
            'one renamed archived category revision 3',
            'one confirmed 6500 expense linked by stable category ID',
            'saved this-month shared category query in same group',
          ],
        },
        null,
        2,
      ) + '\n',
    );
  } finally {
    db.close();
  }

  console.log('iOS category persistence verification passed.');
} catch (error) {
  await writeFile(
    output,
    JSON.stringify({ ...evidence, passed: false, error: String(error) }, null, 2) + '\n',
  );
  throw error;
}
