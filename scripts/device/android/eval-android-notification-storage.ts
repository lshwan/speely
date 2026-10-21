import { androidTestDevice } from './android-test-device';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const exec = promisify(execFile);

const adb = '/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const serial = 'emulator-5556';

const delivery = process.env.SPEELY_NOTIFICATION_SUITE === 'delivery';

const retry = process.env.SPEELY_NOTIFICATION_SUITE === 'retry';

const ownerScope = process.env.SPEELY_NOTIFICATION_SUITE === 'owner';

const runAdb = (args: string[]) =>
  exec(adb, ['-s', serial, ...args], { timeout: 60000, maxBuffer: 3_000_000 });

const report: {
  createdAt: string;
  provenance: string;
  passed: boolean;
  device?: { avd: string; sdk: number; pageSize: number };
  output?: string;
  error?: string;
  sourceHashes?: Record<string, string>;
} = {
  createdAt: new Date().toISOString(),
  provenance:
    'Dedicated Android emulator (OS/page size in device field) instrumentation; synthetic direct notification callbacks, actual bounded worker and Android Keystore/SharedPreferences; no OS notification delivery, bank samples, API, UI or LLM inference',
  passed: false,
};

if (delivery)
  report.provenance =
    'Dedicated Android emulator (OS/page size in device field) instrumentation; actual OS-posted synthetic notifications, actual listener connection, Android Keystore and storage; permissions granted with OS commands; no bank samples, API, UI or LLM inference';

if (ownerScope)
  report.provenance =
    'Dedicated Android emulator (OS/page size in device field) instrumentation; actual Android Keystore/encrypted inbox with synthetic records, wrong/missing owner and delayed account-switch mutation checks; no UI, API or LLM inference';

if (retry)
  report.provenance =
    'Dedicated Android emulator (OS/page size in device field), actual encrypted retry reservations across two separate instrumentation processes and force-stop; controlled internal clock, synthetic stored result, no actual model inference';

try {
  await runAdb(['wait-for-device']);
  const until = Date.now() + 120000;

  while ((await runAdb(['shell', 'getprop', 'sys.boot_completed'])).stdout.trim() !== '1') {
    if (Date.now() > until) throw new Error('Emulator boot timeout');
    await new Promise(resolve => setTimeout(resolve, 1000));
  }

  report.device = await androidTestDevice((...args) => runAdb(args));
  console.log('Building actual native app and instrumentation');

  await exec(
    './gradlew',
    [':app:testDebugUnitTest', ':app:assembleDebug', ':app:assembleDebugAndroidTest'],
    {
      cwd: 'android',
      env: {
        ...process.env,
        JAVA_HOME: '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
      },
      timeout: 600000,
      maxBuffer: 5_000_000,
    },
  );

  await runAdb(['install', '-r', 'android/app/build/outputs/apk/debug/app-debug.apk']);
  await runAdb([
    'install',
    '-r',
    'android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk',
  ]);

  if (delivery) {
    await runAdb([
      'shell',
      'pm',
      'grant',
      'app.speely.diary',
      'android.permission.POST_NOTIFICATIONS',
    ]);
    await runAdb([
      'shell',
      'cmd',
      'notification',
      'allow_listener',
      'app.speely.diary/.FinancialNotificationListener',
    ]);
  }

  const testClass = retry
    ? 'CaptureRetryTest'
    : ownerScope
      ? 'CaptureOwnerTest'
      : delivery
        ? 'NotificationDeliveryTest'
        : 'NotificationCaptureTest';
  const phases = retry ? ['prepareRetry', 'resumeRetry'] : [''];
  report.output = '';

  for (const phase of phases) {
    if (phase === 'resumeRetry') await runAdb(['shell', 'am', 'force-stop', 'app.speely.diary']);
    const result = await runAdb([
      'shell',
      'am',
      'instrument',
      '-w',
      '-e',
      'speelyCaptureTest',
      'synthetic',
      '-e',
      'class',
      `app.speely.diary.${testClass}${phase ? '#' + phase : ''}`,
      'app.speely.diary.test/androidx.test.runner.AndroidJUnitRunner',
    ]);
    report.output += result.stdout;

    if (
      !/OK \(1 test\)/.test(result.stdout) ||
      /FAILURES!!!|INSTRUMENTATION_FAILED|Process crashed/.test(result.stdout)
    )
      throw new Error('Instrumentation phase did not pass exactly one test');
  }

  report.sourceHashes = {};

  for (const path of [
    'android/app/src/main/java/app/speely/diary/CaptureStore.java',
    'android/app/src/main/java/app/speely/diary/FinancialCapturePlugin.java',
    'app/native/capture.ts',
    'app/native/useCaptureReader.ts',
    'domain/extraction/capture-reader.ts',
    'app/App.tsx',
    'android/app/src/main/java/app/speely/diary/FinancialNotificationListener.java',
    'android/app/src/main/java/app/speely/diary/CaptureWorkQueue.java',
    `android/app/src/androidTest/java/app/speely/diary/${testClass}.java`,
  ])
    report.sourceHashes[path] = createHash('sha256')
      .update(await readFile(path))
      .digest('hex');

  report.passed = true;
} catch (error) {
  report.error = String(error);
  process.exitCode = 1;
}

await writeFile(
  retry
    ? 'reports/android-capture-retry-eval.json'
    : ownerScope
      ? 'reports/android-capture-owner-eval.json'
      : delivery
        ? 'reports/android-notification-delivery-eval.json'
        : 'reports/android-notification-storage-eval.json',
  JSON.stringify(report, null, 2) + '\n',
);

console.log(report);
