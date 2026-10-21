import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const exec = promisify(execFile);

const cryptoCase = process.env.SPEELY_IOS_CRYPTO_CASE ?? 'erasure';

if (!['erasure', 'post-deletion'].includes(cryptoCase)) throw Error('Unknown crypto case');

const postDeletion = cryptoCase === 'post-deletion';

const requiredMethod = postDeletion
  ? 'testPreviouslyDeletedAccountKeyIsAbsent'
  : 'testKeyErasurePreservesOtherAccountAndPreventsRecreation';

let ownerFixture: string | undefined,
  sourceReportSha256: string | undefined,
  ownerSha256: string | undefined;

if (process.platform !== 'darwin') throw new Error('This validation requires macOS and Xcode.');

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

await exec(process.env.SPEELY_RUBY ?? 'ruby', ['scripts/build/setup-ios-crypto-tests.rb']);

const devices = JSON.parse(
  (await exec('xcrun', ['simctl', 'list', 'devices', 'available', '--json'])).stdout,
).devices;

const device = (
  Object.values(devices).flat() as { name: string; udid: string; state: string }[]
).find(d => d.name === 'Speely_Test_iOS18');

if (!device)
  throw new Error(
    'Create the dedicated Speely_Test_iOS18 simulator using the documented iOS setup first.',
  );

const bootedHere = device.state !== 'Booted';

const sources = [
  'ios/App/App/NativeOutboxKeyStore.swift',
  'ios/App/App/NativeModelFilesPlugin.swift',
  'ios/App/SpeelyCryptoTests/SpeelyCryptoTests.swift',
  'ios/App/App.xcodeproj/project.pbxproj',
  'scripts/build/setup-ios-crypto-tests.rb',
  'scripts/device/ios/eval-ios-crypto.ts',
];

const hashes = async () =>
  Object.fromEntries(
    await Promise.all(
      sources.map(async path => [
        path,
        createHash('sha256')
          .update(await readFile(path))
          .digest('hex'),
      ]),
    ),
  );

const before = await hashes(),
  runId = Date.now(),
  resultPath = `.cache/ios-crypto-${runId}.xcresult`,
  logPath = `.cache/ios-crypto-${runId}.log`;

try {
  if (bootedHere) await exec('xcrun', ['simctl', 'boot', device.udid]);
  await exec('xcrun', ['simctl', 'bootstatus', device.udid, '-b']);

  if (postDeletion) {
    const bytes = await readFile('reports/ios-remote-deletion-eval.json');
    const report = JSON.parse(bytes.toString());

    assert.equal(report.remoteErasure?.completed, true);
    assert.equal(report.summary.passedTests, 1);
    assert.equal(report.summary.failedTests, 0);

    const owner = report.remoteErasure.ownerId;
    assert.match(owner, /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);

    sourceReportSha256 = createHash('sha256').update(bytes).digest('hex');
    ownerSha256 = createHash('sha256').update(owner).digest('hex');

    const container = (
      await exec('xcrun', ['simctl', 'get_app_container', device.udid, 'app.speely.diary', 'data'])
    ).stdout.trim();

    assert.ok(container.includes(device.udid));
    ownerFixture = container + '/Documents/speely-test-deleted-owner.txt';

    await mkdir(container + '/Documents', { recursive: true });
    await writeFile(ownerFixture, owner, { mode: 0o600 });
  }

  console.log(`Running native Keychain validation on ${device.name}; result: ${resultPath}`);
  let failure: unknown;

  try {
    const result = await exec(
      'xcodebuild',
      [
        '-workspace',
        'ios/App/App.xcworkspace',
        '-scheme',
        'SpeelyCryptoTests',
        `-only-testing:SpeelyCryptoTests/SpeelyCryptoTests/${requiredMethod}`,
        '-destination',
        `platform=iOS Simulator,id=${device.udid}`,
        '-configuration',
        'Debug',
        '-parallel-testing-enabled',
        'NO',
        '-derivedDataPath',
        '.cache/ios-build',
        '-resultBundlePath',
        resultPath,
        'CODE_SIGNING_ALLOWED=YES',
        'CODE_SIGN_IDENTITY=-',
        'CODE_SIGN_STYLE=Manual',
        'test',
      ],
      { maxBuffer: 32 * 1024 * 1024 },
    );
    await writeFile(logPath, result.stdout + result.stderr);
  } catch (error) {
    failure = error;
    const output = error as { stdout?: string; stderr?: string };
    await writeFile(logPath, (output.stdout ?? '') + (output.stderr ?? ''));
  }

  const summary = JSON.parse(
    (await exec('xcrun', ['xcresulttool', 'get', 'test-results', 'summary', '--path', resultPath]))
      .stdout,
  );
  const tree = JSON.parse(
    (await exec('xcrun', ['xcresulttool', 'get', 'test-results', 'tests', '--path', resultPath]))
      .stdout,
  );
  const after = await hashes();

  await writeFile(
    postDeletion
      ? 'reports/ios-post-deletion-keychain-validation.json'
      : 'reports/ios-key-erasure-validation.json',
    JSON.stringify(
      {
        cryptoCase,
        requiredMethod,
        sourceReportSha256,
        ownerSha256,
        resultPath,
        logPath,
        summary,
        tree,
        before,
        after,
        provenance: postDeletion
          ? 'Read-only Security API check of exact synthetic owner from preceding remote deletion UI report; key absent and deletion marker present. Simulator only.'
          : 'Synthetic random accounts; actual simulator Keychain; production key-store source compiled into app-hosted XCTest. Does not exercise the Capacitor bridge or full account-deletion UI.',
      },
      null,
      2,
    ) + '\n',
  );

  if (failure) throw failure;

  assert.deepEqual(after, before);
  assert.equal(summary.passedTests, 1);
  assert.equal(summary.failedTests, 0);
  assert.equal(summary.skippedTests, 0);

  type Node = { nodeIdentifier?: string; result?: string; children?: Node[] };
  const flatten = (nodes: Node[]): Node[] => nodes.flatMap(n => [n, ...flatten(n.children ?? [])]);

  assert.equal(
    flatten(tree.testNodes).find(n => n.nodeIdentifier === `SpeelyCryptoTests/${requiredMethod}()`)
      ?.result,
    'Passed',
  );
  console.log('Native Keychain erasure passed; source hashes unchanged.');
} finally {
  if (ownerFixture) await rm(ownerFixture, { force: true });
  if (bootedHere) await exec('xcrun', ['simctl', 'shutdown', device.udid]);
}
