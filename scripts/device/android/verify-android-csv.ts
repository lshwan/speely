import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const sourceReport = process.env.SPEELY_ANDROID_CSV_REPORT ?? 'reports/android-csv-eval.json';

const report = JSON.parse(await readFile(sourceReport, 'utf8'));

const webSource = await verifyRecordedWebBuildEvidence(report.webBuildEvidence);

assert.equal(report.results.length, 4);

assert.ok(report.results.every((row: { passed: boolean }) => row.passed));

assert.match(report.fixture.name, /^speely-synthetic-\d+\.csv$/);

const raw = await readFile(`.cache/${report.fixture.name}`, 'utf8');

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

assert.equal(hash(raw), report.fixture.sha256);

const sourceDigest = hash(`file:${raw.replaceAll('\r\n', '\n').trim()}`);

const db = new DatabaseSync(report.dbPath, { readOnly: true });

try {
  const users = db.prepare('SELECT id FROM users WHERE name=?').all('Android CSV Tester');
  assert.equal(users.length, 1);

  const records = db.prepare('SELECT owner_id,payload FROM transactions').all();
  assert.equal(records.length, 2);

  for (const [index, expected] of [
    { merchant: '테스트식당', amount: 9000, time: '12:30' },
    { merchant: '다정카페', amount: 5000, time: '10:20' },
  ].entries()) {
    const record = records.find(
      record => JSON.parse(String(record.payload)).merchant === expected.merchant,
    );
    assert.ok(record);

    assert.equal(record.owner_id, users[0].id);
    const row = JSON.parse(String(record.payload));

    for (const [key, value] of Object.entries({
      ...expected,
      date: report.fixture.date,
      currency: 'KRW',
      kind: 'purchase',
      source: 'file',
      payerId: null,
      consumerId: null,
      sourceKey: hash(`speely-import-v1:${sourceDigest}:${index}`),
    }))
      assert.equal(row[key], value, key);

    assert.equal(row.raw, undefined);
    assert.equal(row.sourceExcerpt, undefined);
  }
} finally {
  db.close();
}

await writeFile(
  'reports/android-csv-persistence.json',
  JSON.stringify(
    {
      sourceReport,
      webSource,
      verifiedAt: new Date().toISOString(),
      dbPath: report.dbPath,
      fixtureSha256: report.fixture.sha256,
      rows: 2,
      netAmount: 14000,
      ownerChecked: true,
      sourceKeysChecked: true,
      rawFieldsAbsent: true,
      scope:
        'independent SQLite check for synthetic Android CSV report; not real issuer or physical device qualification',
    },
    null,
    2,
  ) + '\n',
);

console.log('Android CSV SQLite ownership, source keys, fields and 14000 total verified.');
