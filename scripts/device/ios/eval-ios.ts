import { startCategoryDelayProxy } from '../category-delay-proxy';
import { startIOSRemoteErasureFixture } from './ios-remote-erasure-fixture';
import { startDesignSaveFaultProxy } from '../design-save-fault-proxy';
import { utils, write } from 'xlsx';
import { decodeWorkbookText } from '../../../domain/extraction/workbook-text';
import { tableRaw } from '../../../experiments/corpus/extraction-table';
import { startIOSDesignConflictFixture } from './ios-design-conflict-fixture';
import { startIOSConflictFixture } from './ios-conflict-fixture';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { startImportFaultProxy } from '../import-fault-proxy';
import { jevModel } from '../../../domain/jev-model';

const exec = promisify(execFile);

if (process.platform !== 'darwin') throw new Error('iOS validation needs macOS with Xcode.');

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

const suite = process.env.SPEELY_IOS_SUITE ?? 'local';

const jevSuite = suite === 'jev';

const jevReadingSuites: ReadonlySet<string> = new Set([
  'jev',
  'table-cancel',
  'table',
  'table-draft',
  'table-batch',
  'file',
  'csv',
  'import-draft',
  'extraction-failure',
  'missing-year',
  'local',
]);

if (jevReadingSuites.has(suite) && !process.env.TYPESAFE_API_KEY)
  throw new Error(
    'This suite reads card text, columns or categories with Jev and requires TYPESAFE_API_KEY',
  );

if (
  ![
    'jev',
    'table-batch',
    'remote-deletion',
    'missing-year',
    'deletion',
    'table-draft',
    'table-cancel',
    'table',
    'design-save',
    'extraction-failure',
    'local',
    'outbox',
    'categories',
    'password',
    'refresh',
    'people',
    'file',
    'csv',
    'draft',
    'import-draft',
    'design-draft',
    'conflict',
    'session-restart',
    'conflict-latest',
    'people-conflict',
    'people-conflict-latest',
    'design-conflict',
    'design-conflict-latest',
  ].includes(suite)
)
  throw new Error('Unknown SPEELY_IOS_SUITE.');

let categoryDelay: Awaited<ReturnType<typeof startCategoryDelayProxy>> | undefined;

let remoteErasure: Awaited<ReturnType<typeof startIOSRemoteErasureFixture>> | undefined;

let designConflictFixture: Awaited<ReturnType<typeof startIOSDesignConflictFixture>> | undefined;

const designConflictLatestSuite = suite === 'design-conflict-latest';

const designConflictSuite = suite === 'design-conflict' || designConflictLatestSuite;

let conflictFixture: Awaited<ReturnType<typeof startIOSConflictFixture>> | undefined;

const sessionRestartSuite = suite === 'session-restart';

const conflictLatestSuite = suite === 'conflict-latest';

const peopleConflictLatestSuite = suite === 'people-conflict-latest';

const peopleConflictSuite = suite === 'people-conflict' || peopleConflictLatestSuite;

const conflictSuite = suite === 'conflict' || conflictLatestSuite || peopleConflictSuite;

const designSaveSuite = suite === 'design-save';

let designSaveFault: Awaited<ReturnType<typeof startDesignSaveFaultProxy>> | undefined;

const designDraftSuite = suite === 'design-draft';

const draftSuite = suite === 'draft';

const peopleSuite = suite === 'people';

const importDraftSuite = suite === 'import-draft';

const extractionFailureSuite = suite === 'extraction-failure';

const tableBatchSuite = suite === 'table-batch';

const tableDraftSuite = suite === 'table-draft';

const tableCancelSuite = suite === 'table-cancel';

const tableSuite =
  jevSuite || suite === 'table' || tableCancelSuite || tableDraftSuite || tableBatchSuite;

const csvSuite = suite === 'csv' || importDraftSuite;

const fileEncoding = process.env.SPEELY_IOS_FILE_ENCODING ?? 'utf8';

if (!['utf8', 'utf16le'].includes(fileEncoding)) throw new Error('Unknown iOS file test encoding');

const fileSuite = suite === 'file' || csvSuite || extractionFailureSuite || tableSuite;

let fileFixture:
  { path: string; raw: string; sha256: string; encoding: string; bytesSha256: string } | undefined;

const refreshSuite = suite === 'refresh';

const outboxSuite = suite === 'outbox';

let fault: Awaited<ReturnType<typeof startImportFaultProxy>> | undefined;

const passwordSuite = suite === 'password';

const categoriesSuite = process.env.SPEELY_IOS_SUITE === 'categories';

const requiredMethod = jevSuite
  ? 'testNativeJevTableImport'
  : suite === 'remote-deletion'
    ? 'testRemoteAccountDeletion'
    : suite === 'missing-year'
      ? 'testNativeMissingYear'
      : suite === 'deletion'
        ? 'testAccountDeletion'
        : tableBatchSuite
          ? 'testNativeTableBatch'
          : tableDraftSuite
            ? 'testNativeTableDraftRestart'
            : tableCancelSuite
              ? 'testNativeTableCategoryCancel'
              : tableSuite
                ? 'testNativeTableImport'
                : designSaveSuite
                  ? 'testDesignSaveRestart'
                  : extractionFailureSuite
                    ? 'testNativeExtractionFailure'
                    : designConflictLatestSuite
                      ? 'testDesignConflictLatest'
                      : designConflictSuite
                        ? 'testDesignConflict'
                        : peopleConflictLatestSuite
                          ? 'testPeopleConflictLatest'
                          : peopleConflictSuite
                            ? 'testPeopleConflict'
                            : sessionRestartSuite
                              ? 'testSessionRepeatedRestart'
                              : conflictLatestSuite
                                ? 'testTransactionConflictLatest'
                                : conflictSuite
                                  ? 'testTransactionConflict'
                                  : designDraftSuite
                                    ? 'testDesignDraftRestart'
                                    : importDraftSuite
                                      ? 'testImportDraftRestart'
                                      : csvSuite
                                        ? 'testNativeCSVImport'
                                        : draftSuite
                                          ? 'testManualDraftRestart'
                                          : fileSuite
                                            ? 'testNativeFileImport'
                                            : peopleSuite
                                              ? 'testTransactionPeople'
                                              : refreshSuite
                                                ? 'testImportRefreshRecovery'
                                                : passwordSuite
                                                  ? 'testPasswordChange'
                                                  : categoriesSuite
                                                    ? 'testSharedCategories'
                                                    : outboxSuite
                                                      ? 'testImportOutboxRestart'
                                                      : 'testAccountManualAndLocalModel';

const runId = Date.now().toString();

const sourceSha256 = createHash('sha256')
  .update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift'))
  .digest('hex');

const resultPath = resolve(`.cache/ios-${runId}.xcresult`);

async function run(command: string, args: string[], env = process.env) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', env });

    child.on('error', reject);
    child.on('exit', code =>
      code === 0 ? resolve() : reject(new Error(`${command} exited ${code}`)),
    );
  });
}

const httpTrace: unknown[] = [];

let peopleFixture: unknown;

const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  env: {
    ...process.env,
    PORT: '0',
    SPEELY_TRACE_HTTP: '1',
    SPEELY_DB: `.cache/ios-${runId}.sqlite`,
    SPEELY_ORIGINS: 'capacitor://localhost',
  },
  stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
});

server.on('message', m => {
  if (
    m &&
    typeof m === 'object' &&
    'type' in m &&
    m.type === 'http-trace' &&
    httpTrace.length < 10000
  )
    httpTrace.push(m);
});

try {
  let origin = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Isolated API startup timed out')), 30000);

    server.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });

    server.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`API exited ${code}`));
    });

    server.on('message', message => {
      if (
        message &&
        typeof message === 'object' &&
        'type' in message &&
        message.type === 'ready' &&
        'address' in message &&
        typeof message.address === 'string'
      ) {
        clearTimeout(timer);
        resolve(message.address);
      }
    });
  });

  if (tableCancelSuite) {
    categoryDelay = await startCategoryDelayProxy(origin);
    origin = categoryDelay.origin;
  }

  if (suite === 'remote-deletion') {
    remoteErasure = await startIOSRemoteErasureFixture(origin, `.cache/ios-${runId}.sqlite`);
    origin = remoteErasure.origin;
  }

  if (designSaveSuite) {
    designSaveFault = await startDesignSaveFaultProxy(origin);
    origin = designSaveFault.origin;
  }

  if (designConflictSuite) {
    designConflictFixture = await startIOSDesignConflictFixture(origin);
    origin = designConflictFixture.origin;
  }

  if (conflictSuite) {
    conflictFixture = await startIOSConflictFixture(
      origin,
      peopleConflictSuite ? 'people' : 'confirm',
    );
    origin = conflictFixture.origin;
  }

  if (peopleSuite) {
    const register = async (name: string, email: string) => {
      const response = await fetch(origin + '/api/auth/register', {
        method: 'POST',
        headers: { origin: 'capacitor://localhost', 'content-type': 'application/json' },
        body: JSON.stringify({ name, email, password: 'test-password-123!' }),
      });

      if (!response.ok) throw new Error('Synthetic people account setup failed');
      const data = (await response.json()) as { user: { id: string }; csrf: string };
      const cookie = response.headers
        .getSetCookie()
        .find(value => value.startsWith('speely_session='))
        ?.split(';')[0];
      if (!cookie) throw new Error('Missing setup session');
      return { ...data, cookie };
    };

    const owner = await register('iOS People Tester', 'ios-people@example.test');
    const spouse = await register('iOS Partner', 'ios-partner@example.test');

    const request = async (path: string, account: typeof owner, body?: unknown) => {
      const response = await fetch(origin + '/api' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          origin: 'capacitor://localhost',
          cookie: account.cookie,
          'x-csrf-token': account.csrf,
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });

      if (!response.ok)
        throw new Error(`Synthetic people setup failed: ${path}, ${response.status}`);
      return response.json();
    };

    const me = (await request('/me', owner)) as { groups: { id: string }[] };
    const group = me.groups[0].id;
    const invite = (await request(`/groups/${group}/invites`, owner, {})) as { token: string };
    await request('/invites/join', spouse, { token: invite.token });

    peopleFixture = {
      ownerId: owner.user.id,
      spouseId: spouse.user.id,
      groupId: group,
      provenance:
        'Two synthetic accounts and spouse membership prepared through actual API; transactions and dashboard will be entered in XCTest UI',
    };
  }

  if (outboxSuite || refreshSuite) {
    fault = await startImportFaultProxy(
      origin,
      refreshSuite ? 'refresh' : 'response-loss',
      refreshSuite,
    );
    origin = fault.origin;
  }

  const { stdout } = await exec('xcrun', ['simctl', 'list', 'devices', 'available', '--json']);
  const devices = Object.values(JSON.parse(stdout).devices).flat() as {
    name: string;
    udid: string;
    state: string;
  }[];
  let device = devices.find(device => device.name === 'Speely_Test_iOS18');

  if (!device) {
    const created = await exec('xcrun', [
      'simctl',
      'create',
      'Speely_Test_iOS18',
      'com.apple.CoreSimulator.SimDeviceType.iPhone-16',
      'com.apple.CoreSimulator.SimRuntime.iOS-18-1',
    ]);
    device = { name: 'Speely_Test_iOS18', udid: created.stdout.trim(), state: 'Shutdown' };
  }

  if (device.state !== 'Booted') await run('xcrun', ['simctl', 'boot', device.udid]);
  await run('xcrun', ['simctl', 'bootstatus', device.udid, '-b']);

  if (fileSuite) {
    const groups = (
      await exec('xcrun', [
        'simctl',
        'get_app_container',
        device.udid,
        'com.apple.DocumentsApp',
        'groups',
      ])
    ).stdout;
    const group = groups
      .split(/\r?\n/)
      .map(line => line.split('\t'))
      .find(parts => parts[0] === 'group.com.apple.FileProvider.LocalStorage')?.[1];

    if (!group || !group.includes(`/CoreSimulator/Devices/${device.udid}/`))
      throw new Error('Unexpected synthetic file provider path');

    const directory = resolve(group, 'File Provider Storage', 'Speely Synthetic');
    await mkdir(directory, { recursive: true });

    const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
    let raw = extractionFailureSuite
      ? tableRaw
      : csvSuite
        ? `카드사,가맹점,금액,날짜,시간,구분,할부,통화\r\n삼성카드,테스트식당,"9,000원",${date},12:30,승인,일시불,KRW\r\n삼성카드,다정카페,"5,000원",${date},10:20,승인,일시불,KRW`
        : `삼성카드 승인 9,000원 KRW 테스트식당 ${date} 12:30 일시불\n\n삼성카드 승인 5,000원 KRW 다정카페 ${date} 10:20 일시불`;

    const path = resolve(
      directory,
      tableSuite
        ? 'speely-synthetic-card.xlsx'
        : csvSuite
          ? 'speely-synthetic-card.csv'
          : 'speely-synthetic-card.txt',
    );
    let bytes =
      fileEncoding === 'utf16le'
        ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(raw, 'utf16le')])
        : Buffer.from(raw);

    if (tableSuite) {
      const book = utils.book_new();
      utils.book_append_sheet(
        book,
        utils.aoa_to_sheet([
          ['가맹점', '결제원금', '거래일자', '이용금액'],
          ...(tableBatchSuite
            ? Array.from({ length: 100 }, (_, i) => [`앞쪽 거래 ${i + 1}`, 1000, date, 1000])
            : tableDraftSuite
              ? Array.from({ length: 100 }, () => [null, null, null, null])
              : []),
          ['테스트식당', 3000, date, 9000],
          ['다정카페', 1000, date, 5000],
          ...(tableCancelSuite
            ? Array.from({ length: 24 }, (_, i) => [
                `중지시험 ${i + 1}호 커피전문점`,
                1000,
                date,
                1000,
              ])
            : []),
          ['합계', 4000, null, 14000],
        ]),
        '내역',
      );
      bytes = write(book, { type: 'buffer', bookType: 'xlsx' });
      raw = decodeWorkbookText(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      );
    }

    await writeFile(path, bytes);

    fileFixture = {
      path,
      raw,
      sha256: createHash('sha256').update(raw).digest('hex'),
      encoding: tableSuite ? 'xlsx' : fileEncoding,
      bytesSha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }

  await run('npx', ['tsx', 'scripts/build/native-debug.ts'], {
    ...process.env,
    SPEELY_NATIVE_PLATFORM: 'ios',
    SPEELY_API_ORIGIN: origin,
  });
  const nativeHttpPath =
    'node_modules/@capacitor/ios/Capacitor/Capacitor/Plugins/HttpRequestHandler.swift';
  const nativeHttpSha256 = createHash('sha256')
    .update(await readFile(nativeHttpPath))
    .digest('hex');
  const patchScriptSha256 = createHash('sha256')
    .update(await readFile('scripts/build/patch-native.mjs'))
    .digest('hex');
  const webBuildEvidence = JSON.parse(
    await readFile('ios/App/App/public/speely-web-build.json', 'utf8'),
  );
  await verifyRecordedWebBuildEvidence(webBuildEvidence);
  await run(process.env.SPEELY_RUBY ?? 'ruby', ['scripts/build/setup-ios-tests.rb']);
  // Reinstall the test-only runner so XCTest cannot reuse a previous loaded bundle.
  await exec('xcrun', [
    'simctl',
    'uninstall',
    device.udid,
    'app.speely.diary.uitests.xctrunner',
  ]).catch(() => {});
  let testError: unknown;

  try {
    await run('xcodebuild', [
      '-workspace',
      'ios/App/App.xcworkspace',
      '-scheme',
      'SpeelyUITests',
      '-destination',
      `platform=iOS Simulator,id=${device.udid}`,
      '-configuration',
      'Debug',
      `-only-testing:SpeelyUITests/SpeelyUITests/${requiredMethod}`,
      '-parallel-testing-enabled',
      'NO',
      '-maximum-concurrent-test-simulator-destinations',
      '1',
      '-derivedDataPath',
      '.cache/ios-build',
      '-resultBundlePath',
      resultPath,
      'CODE_SIGNING_ALLOWED=YES',
      'CODE_SIGN_IDENTITY=-',
      'CODE_SIGN_STYLE=Manual',
      'test',
    ]);
  } catch (error) {
    testError = error;
  }

  const summary = await exec('xcrun', [
    'xcresulttool',
    'get',
    'test-results',
    'summary',
    '--path',
    resultPath,
  ]);
  const tree = JSON.parse(
    (await exec('xcrun', ['xcresulttool', 'get', 'test-results', 'tests', '--path', resultPath]))
      .stdout,
  );
  type TestNode = { nodeIdentifier?: string; result?: string; children?: TestNode[] };
  const flatten = (nodes: TestNode[]): TestNode[] =>
    nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);
  const currentTest = flatten(tree.testNodes ?? []).find(
    node => node.nodeIdentifier === `SpeelyUITests/${requiredMethod}()`,
  );

  await writeFile(
    jevSuite
      ? 'reports/ios-jev-eval.json'
      : suite === 'remote-deletion'
        ? 'reports/ios-remote-deletion-eval.json'
        : suite === 'missing-year'
          ? 'reports/ios-missing-year-eval.json'
          : suite === 'deletion'
            ? 'reports/ios-deletion-eval.json'
            : tableBatchSuite
              ? 'reports/ios-table-batch-eval.json'
              : tableDraftSuite
                ? 'reports/ios-table-draft-eval.json'
                : tableCancelSuite
                  ? 'reports/ios-table-cancel-eval.json'
                  : tableSuite
                    ? 'reports/ios-table-eval.json'
                    : designSaveSuite
                      ? 'reports/ios-design-save-eval.json'
                      : extractionFailureSuite
                        ? 'reports/ios-extraction-failure-eval.json'
                        : designConflictLatestSuite
                          ? 'reports/ios-design-conflict-latest-eval.json'
                          : designConflictSuite
                            ? 'reports/ios-design-conflict-eval.json'
                            : peopleConflictLatestSuite
                              ? 'reports/ios-people-conflict-latest-eval.json'
                              : peopleConflictSuite
                                ? 'reports/ios-people-conflict-eval.json'
                                : sessionRestartSuite
                                  ? 'reports/ios-session-restart-eval.json'
                                  : conflictLatestSuite
                                    ? 'reports/ios-conflict-latest-eval.json'
                                    : conflictSuite
                                      ? 'reports/ios-conflict-eval.json'
                                      : designDraftSuite
                                        ? 'reports/ios-design-draft-eval.json'
                                        : importDraftSuite
                                          ? 'reports/ios-import-draft-eval.json'
                                          : csvSuite
                                            ? 'reports/ios-csv-eval.json'
                                            : draftSuite
                                              ? 'reports/ios-draft-eval.json'
                                              : fileSuite
                                                ? 'reports/ios-file-eval.json'
                                                : peopleSuite
                                                  ? 'reports/ios-people-eval.json'
                                                  : refreshSuite
                                                    ? 'reports/ios-refresh-eval.json'
                                                    : passwordSuite
                                                      ? 'reports/ios-password-eval.json'
                                                      : categoriesSuite
                                                        ? 'reports/ios-categories-eval.json'
                                                        : outboxSuite
                                                          ? 'reports/ios-outbox-eval.json'
                                                          : 'reports/ios-eval.json',
    JSON.stringify(
      {
        categoryProvider: jevReadingSuites.has(suite) ? `real-${jevModel}` : null,
        categoryDelay: categoryDelay?.evidence(),
        remoteErasure: remoteErasure?.evidence(),
        designSaveFault: designSaveFault?.evidence(),
        designConflictFixture: designConflictFixture?.evidence(),
        nativeHttpSha256,
        patchScriptSha256,
        conflictFixture: conflictFixture?.evidence(),
        webBuildEvidence,
        httpTrace,
        fileFixture,
        peopleFixture,
        transportFault: fault?.evidence(),
        sourceSha256,
        requiredMethod,
        dbPath: `.cache/ios-${runId}.sqlite`,
        testNodes: tree.testNodes,
        createdAt: new Date().toISOString(),
        provenance:
          'Synthetic accounts and transactions; actual iOS simulator and native app; isolated per-run API and DB',
        resultPath,
        summary: JSON.parse(summary.stdout),
      },
      null,
      2,
    ) + '\n',
  );

  if (testError) throw testError;

  if (tableCancelSuite) {
    const evidence = categoryDelay?.evidence();

    if (
      evidence?.requests !== 2 ||
      evidence.successfulResponses !== 2 ||
      evidence.delayedResponses !== 1
    )
      throw new Error('Expected one delayed cancelled batch and one actual successful retry');
  }

  if (
    jevSuite &&
    !httpTrace.some(
      (event: any) =>
        event.stage === 'response' &&
        event.route === '/api/categories/suggest' &&
        event.status === 200,
    )
  )
    throw new Error('Actual successful category request not observed');

  if (remoteErasure && !remoteErasure.evidence().completed)
    throw Error('Remote deletion did not complete: ' + JSON.stringify(remoteErasure.evidence()));

  if (
    designSaveSuite &&
    (!designSaveFault?.evidence().droppedResponses ||
      !designSaveFault.evidence().resumed ||
      designSaveFault.evidence().successfulWrites < 2)
  )
    throw new Error('Required real design response loss and retry not observed');

  if (
    refreshSuite &&
    (fault?.evidence().failedReads !== 1 ||
      fault.evidence().importWrites !== 1 ||
      fault.evidence().failedStartupReads !== 1)
  )
    throw new Error('Expected one committed import and one forced refresh failure.');

  if (outboxSuite && (!fault?.evidence().droppedResponses || !fault.evidence().resumed))
    throw new Error('Required real response loss and restart were not observed');

  if (currentTest?.result !== 'Passed')
    throw new Error(
      'The required current iOS test did not pass; do not accept cached or skipped results.',
    );
} finally {
  categoryDelay?.close();
  remoteErasure?.close();
  designSaveFault?.close();
  designConflictFixture?.close();
  conflictFixture?.close();
  fault?.close();
  server.kill('SIGTERM');
  if (fileFixture) await rm(fileFixture.path, { force: true });
}
