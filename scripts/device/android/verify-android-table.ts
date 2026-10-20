import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';
import { decodeWorkbookText } from '../../../domain/extraction/workbook-text';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const sourceReport = process.env.SPEELY_ANDROID_TABLE_REPORT ?? 'reports/android-table-eval.json';

const report = JSON.parse(await readFile(sourceReport, 'utf8'));

const webSource = await verifyRecordedWebBuildEvidence(report.webBuildEvidence);

const cancellation = process.env.SPEELY_ANDROID_TABLE_CANCEL === '1';

const tableBatch = process.env.SPEELY_ANDROID_TABLE_BATCH === '1';

const bulkIssuerEdits = process.env.SPEELY_ANDROID_BULK_ISSUER === '1';

assert.equal(report.bulkIssuerEdits ?? false, bulkIssuerEdits);

assert.ok(!bulkIssuerEdits || tableBatch);

const count = tableBatch ? 2 : 1;

const total = tableBatch ? 6201 : 3000;

const tableDraft = process.env.SPEELY_ANDROID_TABLE_DRAFT === '1';

assert.ok(!(tableDraft && cancellation));

assert.ok(!(tableBatch && (tableDraft || cancellation)));

assert.equal(report.tableBatch ?? false, tableBatch);

if (tableBatch) {
  assert.equal(report.expectedCount, 2);
  assert.equal(report.expectedTotal, 6201);
  assert.equal(report.transactionRow, 102);
}

assert.equal(
  report.results.length,
  (cancellation || tableDraft ? 4 : 3) + (bulkIssuerEdits ? 1 : 0),
);

if (bulkIssuerEdits)
  assert.equal(
    report.results.filter((row: { flow: string }) =>
      row.flow.startsWith('explicit bulk issuer edit'),
    ).length,
    1,
  );

if (tableDraft) {
  assert.equal(report.tableDraft, true);
  assert.equal(report.transactionRow, 102);
  assert.equal(
    report.results.filter((row: { flow: string }) =>
      row.flow.startsWith('native encrypted draft beyond source row 100'),
    ).length,
    1,
  );
}

if (cancellation)
  assert.equal(
    report.results.filter((row: { flow: string }) =>
      row.flow.startsWith('actual Jev category cancellation'),
    ).length,
    1,
  );

assert.ok(report.results.every((row: { passed: boolean }) => row.passed));

assert.equal(new Set(report.connectedPids).size, tableDraft ? 3 : 2);

const profiles: Record<string, [number, number]> = {
  Speely_Test_API34: [34, 4096],
  Speely_Test_API35: [35, 4096],
  Speely_Test_API36_16K: [36, 16384],
  Speely_Test_API36_16K_Table: [36, 16384],
};

const avd = process.env.SPEELY_ANDROID_AVD ?? 'Speely_Test_API36_16K';

assert.ok(profiles[avd]);

assert.equal(report.testedDevice.avd, avd);

assert.equal(report.testedDevice.sdk, profiles[avd][0]);

assert.equal(report.testedDevice.pageSize, profiles[avd][1]);

assert.match(report.fixture.name, /^speely-synthetic-\d+\.xlsx$/);

const bytes = await readFile(`.cache/${report.fixture.name}`);

const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

assert.equal(hash(bytes), report.fixture.sha256);

const raw = decodeWorkbookText(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
);

assert.equal(hash(raw), report.fixture.sourceTextSha256);

const sourceDigest = hash(`file:${raw.replaceAll('\r\n', '\n').trim()}`);

const db = new DatabaseSync(report.dbPath, { readOnly: true });

try {
  const users = db.prepare('SELECT id FROM users WHERE name=?').all('Android Table Tester');
  assert.equal(users.length, 1);

  const records = db.prepare('SELECT owner_id,payload FROM transactions').all();
  assert.equal(records.length, count);

  records.sort(
    (a, b) => JSON.parse(String(a.payload)).amount - JSON.parse(String(b.payload)).amount,
  );
  assert.equal(
    records.reduce((sum, record) => sum + JSON.parse(String(record.payload)).amount, 0),
    total,
  );

  for (const [index, record] of records.entries()) {
    assert.equal(record.owner_id, users[0].id);
    const row = JSON.parse(String(record.payload));

    for (const [key, value] of Object.entries({
      merchant: '다정 커피전문점',
      category: '카페',
      classification: 'suggested',
      amount: tableBatch ? 3100 + index : 3000,
      time: null,
      date: report.fixture.date,
      currency: 'KRW',
      kind: 'purchase',
      source: 'file',
      issuer: bulkIssuerEdits ? (index === 0 ? '하나카드' : '우리카드') : '시험카드',
      payerId: null,
      consumerId: null,
      sourceKey: hash(
        `speely-import-v1:${sourceDigest}:table-row-${tableBatch ? 102 + index : tableDraft ? 102 : 2}`,
      ),
    }))
      assert.equal(row[key], value, key);

    assert.equal(row.raw, undefined);
    assert.equal(row.sourceExcerpt, undefined);
  }
} finally {
  db.close();
}

await writeFile(
  bulkIssuerEdits
    ? 'reports/android-bulk-issuer-persistence.json'
    : tableBatch
      ? 'reports/android-table-batch-persistence.json'
      : tableDraft
        ? 'reports/android-table-draft-persistence.json'
        : cancellation
          ? 'reports/android-table-category-cancel-persistence.json'
          : 'reports/android-table-persistence.json',
  JSON.stringify(
    {
      passed: true,
      bulkIssuerEdits,
      sourceReport,
      webSource,
      verifiedAt: new Date().toISOString(),
      dbPath: report.dbPath,
      fixtureSha256: hash(bytes),
      rows: count,
      netAmount: total,
      ownerChecked: true,
      sourceKeysChecked: true,
      rawFieldsAbsent: true,
      scope:
        'Independent fixture bytes, decoder and SQLite verification following the Jev column suggestion and Jev categories through the isolated API plus explicit user correction. App restart is recorded by the runner. Not autonomous extraction, real issuer or physical device qualification.',
    },
    null,
    2,
  ) + '\n',
);

console.log(
  `Android XLSX bytes, SQLite ownership, source keys and ${count} rows/${total} total verified.`,
);
