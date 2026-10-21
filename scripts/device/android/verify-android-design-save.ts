import { readFile, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';

const sourceReport =
  process.env.SPEELY_ANDROID_DESIGN_SAVE_REPORT ?? 'reports/android-design-save-fresh-eval.json';

const r = JSON.parse(await readFile(sourceReport, 'utf8'));

const webSource = await verifyRecordedWebBuildEvidence(r.webBuildEvidence);

assert.equal(r.results.length, 3);

assert.ok(r.results.every((row: { passed: boolean }) => row.passed));

assert.equal(new Set(r.connectedPids).size, 3);

assert.equal(r.queueBefore, 1);

assert.equal(r.queueAfter, 1);

assert.ok(r.transportFault.droppedResponses > 0);

assert.equal(r.transportFault.resumed, true);

assert.ok(r.transportFault.successfulWrites >= 2);

const db = new DatabaseSync(r.dbPath, { readOnly: true });

try {
  const users = db.prepare('SELECT id FROM users WHERE name=?').all('Android Design Save Tester');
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
} finally {
  db.close();
}

await writeFile(
  'reports/android-design-save-persistence.json',
  JSON.stringify(
    {
      passed: true,
      createdAt: new Date().toISOString(),
      sourceReport,
      webSource,
      dbPath: r.dbPath,
      transportFault: r.transportFault,
      queueBefore: r.queueBefore,
      queueAfter: r.queueAfter,
      dashboardCount: 1,
      revision: 1,
      theme: 'peach',
      font: 'hand',
      transactions: 0,
      provenance:
        'Independent SQLite/current web source verification. Native process restarts and queue counts are recorded by the actual Android runner. Synthetic account, injected response loss; no model inference or physical device qualification.',
    },
    null,
    2,
  ) + '\n',
);

console.log(
  'Android design save: independent owner, single revision-1 document, theme/font and current source verified.',
);
