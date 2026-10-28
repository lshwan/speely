import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  suiteAuthFieldsVariable,
  type SuiteAuthFields,
} from '../../build/suite-auth-fields-plugin';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';
import { assertAppTargets } from './ios-app-origin';
import type { SuiteSimulator } from './ios-simulator';
import { buildForTesting, builtAppPath, runLogged, type XcodeScheme } from './xcode-tests';

export async function sha256Of(path: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

/**
 * Builds the web assets for one API origin, the app and the schemes' test bundles, once, and refuses
 * a build whose own files name another origin. Returns the build's evidence for the reports.
 */
export async function buildSimulatorTestApp(options: {
  logDirectory: string;
  simulator: SuiteSimulator;
  origin: string;
  ruby: string;
  schemes: readonly XcodeScheme[];
  authFields: SuiteAuthFields;
  interrupted: AbortSignal;
}): Promise<Record<string, unknown>> {
  const { logDirectory, simulator, origin, ruby, schemes, authFields, interrupted } = options;
  await runLogged(process.execPath, ['--import', 'tsx', 'scripts/build/native-debug.ts'], {
    logPath: join(logDirectory, 'native-debug.log'),
    signal: interrupted,
    env: {
      ...process.env,
      SPEELY_NATIVE_PLATFORM: 'ios',
      SPEELY_API_ORIGIN: origin,
      [suiteAuthFieldsVariable]: authFields,
    },
  });
  const webBuildEvidence: unknown = JSON.parse(
    await readFile('ios/App/App/public/speely-web-build.json', 'utf8'),
  );
  await verifyRecordedWebBuildEvidence(webBuildEvidence, process.cwd(), authFields);
  // Loads setup-ios-tests.rb too: both test targets and schemes exist after it.
  await runLogged(ruby, ['scripts/build/setup-ios-crypto-tests.rb'], {
    logPath: join(logDirectory, 'setup-tests.log'),
    signal: interrupted,
  });
  for (const scheme of schemes)
    await buildForTesting({
      scheme,
      udid: simulator.udid,
      logPath: join(logDirectory, `build-${scheme}.log`),
      signal: interrupted,
    });
  await assertAppTargets(builtAppPath, origin);

  return {
    authFields,
    webBuildEvidence,
    nativeHttpSha256: await sha256Of(
      'node_modules/@capacitor/ios/Capacitor/Capacitor/Plugins/HttpRequestHandler.swift',
    ),
    patchScriptSha256: await sha256Of('scripts/build/patch-native.mjs'),
  };
}
