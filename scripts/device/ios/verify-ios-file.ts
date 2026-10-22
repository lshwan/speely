import { readImportTable } from '../../../domain/extraction/table-import';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';
import { jevModel } from '../../../domain/jev-model';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { suiteSimulatorName } from './ios-simulator';
import { suiteReportPaths } from './ios-suite-report';

const { sourceReport, output } = suiteReportPaths(process.argv);

const report = JSON.parse(await readFile(sourceReport, 'utf8'));

const suite = String(report.suite);

const extractionFailureSuite = suite === 'extraction-failure';

const tableBatchSuite = suite === 'table-batch';

const tableDraftSuite = suite === 'table-draft';

const tableCancelSuite = suite === 'table-cancel';

const jevSuite = suite === 'jev';

const jevOnly = jevSuite || tableCancelSuite;

const tableSuite =
  jevSuite || suite === 'table' || tableCancelSuite || tableDraftSuite || tableBatchSuite;

const importDraftSuite = suite === 'import-draft';

const csvSuite = suite === 'csv' || importDraftSuite;

const method = jevSuite
  ? 'testNativeJevTableImport'
  : tableBatchSuite
    ? 'testNativeTableBatch'
    : tableDraftSuite
      ? 'testNativeTableDraftRestart'
      : tableCancelSuite
        ? 'testNativeTableCategoryCancel'
        : tableSuite
          ? 'testNativeTableImport'
          : extractionFailureSuite
            ? 'testNativeExtractionFailure'
            : importDraftSuite
              ? 'testImportDraftRestart'
              : csvSuite
                ? 'testNativeCSVImport'
                : 'testNativeFileImport';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

const evidence: Record<string, unknown> = {
  createdAt: new Date().toISOString(),
  sourceReport,
  provenance: extractionFailureSuite
    ? 'Actual iOS document picker and synthetic-Jev empty-result failure UI plus independent zero-transaction SQLite checks; synthetic table, not extraction accuracy or physical/issuer qualification'
    : 'Actual iOS document picker and synthetic-Jev reading XCTest plus independent SQLite checks; synthetic file, not issuer format or physical device qualification',
};

try {
  Object.assign(evidence, { resultPath: report.resultPath, dbPath: report.dbPath });
  type TestNode = { nodeIdentifier?: string; result?: string; children?: TestNode[] };
  const flatten = (nodes: TestNode[]): TestNode[] =>
    nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);
  assert.equal(report.requiredMethod, method);

  assert.equal(
    report.nativeHttpSha256,
    hash(
      await readFile(
        'node_modules/@capacitor/ios/Capacitor/Capacitor/Plugins/HttpRequestHandler.swift',
        'utf8',
      ),
    ),
  );
  assert.equal(
    report.patchScriptSha256,
    hash(await readFile('scripts/build/patch-native.mjs', 'utf8')),
  );
  evidence.webSource = await verifyRecordedWebBuildEvidence(report.webBuildEvidence);
  assert.equal(
    report.sourceSha256,
    hash(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift', 'utf8')),
  );
  assert.equal(
    flatten(report.testNodes).find(node => node.nodeIdentifier === `SpeelyUITests/${method}()`)
      ?.result,
    'Passed',
  );
  if (csvSuite) assert.ok(String(report.fileFixture.path).endsWith('.csv'));

  const raw = String(report.fileFixture.raw);
  assert.equal(hash(raw), report.fileFixture.sha256);

  if (tableSuite) {
    assert.ok(String(report.fileFixture.path).endsWith('.xlsx'));
    assert.equal(report.fileFixture.encoding, 'xlsx');

    evidence.reportedFileBytesSha256 = report.fileFixture.bytesSha256;
    evidence.provenance =
      'Actual iOS XLSX picker, synthetic-Jev reading plus explicit user correction, independent SQLite/source-key checks; not autonomous extraction or issuer qualification. Fixture byte hash is reported by the runner, not independently re-read after cleanup.';
  } else if (report.fileFixture.encoding) {
    assert.ok(['utf8', 'utf16le'].includes(report.fileFixture.encoding));
    const bytes =
      report.fileFixture.encoding === 'utf16le'
        ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(raw, 'utf16le')])
        : Buffer.from(raw);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), report.fileFixture.bytesSha256);

    evidence.fileEncoding = report.fileFixture.encoding;
    evidence.fileBytesSha256 = report.fileFixture.bytesSha256;
  }

  assert.equal(report.categoryProvider, `synthetic-${jevModel}`);

  if (jevOnly) {
    assert.ok(
      report.httpTrace.some(
        (event: any) =>
          event.stage === 'response' &&
          event.route === '/api/categories/suggest' &&
          event.status === 200,
      ),
    );
    evidence.provenance =
      'Actual iOS XLSX picker, explicit column selection, the category API answered by the synthetic Jev, save/restart and independent SQLite checks. No local inference or physical iPhone qualification.';

    if (tableCancelSuite) {
      assert.equal(report.categoryDelay.requests, 2);
      assert.equal(report.categoryDelay.successfulResponses, 2);
      assert.equal(report.categoryDelay.delayedResponses, 1);
      evidence.categoryDelay = report.categoryDelay;
    }
  }

  const date = raw.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  assert.ok(date);

  if (tableDraftSuite || tableBatchSuite) {
    const table = readImportTable(raw);
    assert.equal(table.length, 104);
    assert.equal(table[101].cells[0], '테스트식당');
    assert.equal(table[102].cells[0], '다정카페');
    evidence.sourceRows = { total: 104, transactions: [102, 103] };
  }

  const sourceDigest = hash(`file:${raw.replaceAll('\r\n', '\n').trim()}`);
  const db = new DatabaseSync(report.dbPath, { readOnly: true });

  try {
    if (jevOnly) {
      const usage = db.prepare('SELECT SUM(requests) AS requests FROM category_usage').get();
      assert.equal(usage?.requests, tableCancelSuite ? 12 : 2);
      evidence.providerReservations = usage?.requests;
    }

    const users = db.prepare('SELECT id FROM users WHERE name=?').all('iOS File Tester');
    assert.equal(users.length, 1);

    const records = db.prepare('SELECT owner_id,payload FROM transactions').all();
    assert.equal(records.length, extractionFailureSuite ? 0 : 2);

    if (extractionFailureSuite) {
      assert.equal(raw.split('\n').length, 4);
      assert.ok(raw.split('\n')[2]?.includes('합성가맹'));
      evidence.ledgerRows = 0;
    } else {
      const expected = [
        {
          merchant: '테스트식당',
          amount: importDraftSuite || tableDraftSuite ? 9100 : 9000,
          time: tableSuite ? null : '12:30',
        },
        { merchant: '다정카페', amount: 5000, time: tableSuite ? null : '10:20' },
      ];

      for (const [index, expectedRow] of expected.entries()) {
        const record = records.find(
          record => JSON.parse(String(record.payload)).merchant === expectedRow.merchant,
        );
        assert.ok(record);

        assert.equal(record.owner_id, users[0].id);
        const row = JSON.parse(String(record.payload));
        for (const [key, value] of Object.entries(expectedRow)) assert.equal(row[key], value);

        assert.equal(row.date, date);
        assert.equal(row.source, 'file');
        assert.equal(row.kind, 'purchase');
        assert.equal(row.currency, 'KRW');
        assert.equal(
          row.issuer,
          suite === 'table'
            ? index === 0
              ? '하나카드'
              : '우리카드'
            : tableSuite
              ? '시험카드'
              : '삼성카드',
        );

        assert.equal(row.payerId, null);
        assert.equal(row.consumerId, null);

        if (tableSuite) {
          assert.equal(row.category, index === 0 ? '식비' : '카페');
          assert.equal(row.classification, 'suggested');
        }

        assert.equal(
          row.sourceKey,
          hash(
            `speely-import-v1:${sourceDigest}:${tableSuite ? `table-row-${index + (tableDraftSuite || tableBatchSuite ? 102 : 2)}` : index}`,
          ),
        );

        assert.equal(row.sourceExcerpt, undefined);
        assert.equal(row.raw, undefined);
      }

      if (tableSuite)
        evidence.categorySuggestions = {
          food: 1,
          cafe: 1,
          classification: 'suggested',
          scope: 'Two synthetic merchants only; not real issuer accuracy',
        };

      evidence.ledgerRows = 2;
      evidence.netAmount = importDraftSuite || tableDraftSuite ? 14100 : 14000;
    }
  } finally {
    db.close();
  }

  const device = String(report.fileFixture.path).match(/\/CoreSimulator\/Devices\/([^/]+)\//)?.[1];
  assert.ok(device);

  assert.equal(report.simulator.udid, device);
  assert.equal(report.simulator.name, suiteSimulatorName);

  if (!jevOnly) {
    Object.assign(evidence, {
      passed: true,
      verified: extractionFailureSuite
        ? [
            'current native failure XCTest passed',
            'the unreadable second row of the synthetic table matches the fixture',
            'independent SQLite has zero partial transactions',
          ]
        : [
            'current native file-picker XCTest passed',
            'two file-source transactions match complete original source hash and row index',
            `correct ${importDraftSuite || tableDraftSuite ? 14100 : 14000} persisted total after restart`,
            'people remain unconfirmed',
          ],
    });
  } else
    Object.assign(evidence, {
      passed: true,
      verified: [
        'current native Jev file-picker XCTest passed',
        'saved categories and exact source keys verified',
        'two rows and 14000 KRW after restart',
        'actual category response observed',
        ...(tableCancelSuite
          ? ['late cancelled batch discarded; only explicit retry persisted']
          : []),
      ],
    });
} catch (error) {
  evidence.passed = false;
  evidence.error = String(error);
  process.exitCode = 1;
}

await writeFile(output, JSON.stringify(evidence, null, 2) + '\n');

console.log(evidence);
