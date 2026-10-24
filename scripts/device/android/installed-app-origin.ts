import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { androidBuildEvidenceFile } from '../../build/native-build-evidence';
import { failedCommandOutput, speelyPackage, type RunAdb } from './physical-device';

const execFileAsync = promisify(execFile);
const unzipTimeoutMs = 60000;
const webBundleMaxBytes = 256 * 1024 * 1024;

const capacitorConfigEntry = 'assets/capacitor.config.json';
const webBundleEntries = 'assets/public/*.js';
const webBuildEvidenceEntry = 'assets/public/speely-web-build.json';
const androidBuildEvidenceEntry = `assets/public/${androidBuildEvidenceFile}`;

// native-debug.ts and native-release.ts write this from the same origin as the bundle's VITE_API_ORIGIN.
const capacitorConfigSchema = z.object({
  server: z.object({ url: z.string().optional() }).optional(),
  plugins: z.object({ NativeModelFiles: z.object({ apiOrigin: z.string() }) }),
});

/** What the installed APK carries: its Capacitor config and its concatenated web bundle scripts. */
export type InstalledAppFiles = { capacitorConfigJson: string; webBundleScripts: string };

export type InstalledOriginVerdict =
  { type: 'suite' } | { type: 'other'; builtOrigin: string } | { type: 'unknown'; reason: string };

/** The origin a suite needs the installed app built for, and how to build that app when it is not. */
type InstalledOriginExpectation = { suiteOrigin: string; instructions: string };

type InstalledOriginRefusal = Exclude<InstalledOriginVerdict, { type: 'suite' }>;

/** The origin the installed app sends API requests to, from its own files, judged against the suite's. */
export function judgeInstalledOrigin(
  files: InstalledAppFiles,
  suiteOrigin: string,
): InstalledOriginVerdict {
  let config: unknown;
  try {
    config = JSON.parse(files.capacitorConfigJson);
  } catch {
    return { type: 'unknown', reason: `its ${capacitorConfigEntry} is not JSON` };
  }

  const parsed = capacitorConfigSchema.safeParse(config);
  if (!parsed.success)
    return { type: 'unknown', reason: `its ${capacitorConfigEntry} records no API origin` };

  // A live-reload build loads its scripts from this URL, so the bundled ones say nothing.
  const liveReloadUrl = parsed.data.server?.url;
  if (liveReloadUrl !== undefined)
    return { type: 'unknown', reason: `it loads its web app from ${liveReloadUrl}` };

  const builtOrigin = parsed.data.plugins.NativeModelFiles.apiOrigin;
  if (builtOrigin !== suiteOrigin) return { type: 'other', builtOrigin };

  // The web client reads its own inlined copy; a hand-patched config alone must not pass.
  const quotedOrigin = ['"', "'", '`'].map(quote => `${quote}${suiteOrigin}${quote}`);
  if (!quotedOrigin.some(literal => files.webBundleScripts.includes(literal)))
    return { type: 'unknown', reason: `its web bundle does not name ${suiteOrigin}` };

  return { type: 'suite' };
}

/** The base APK path from `pm path` output; split APKs list several, and the assets live in base.apk. */
export function baseApkPath(pmPathOutput: string): string | undefined {
  return pmPathOutput
    .split(/\r?\n/)
    .map(line => line.trim().replace(/^package:/, ''))
    .find(path => path.endsWith('/base.apk'));
}

function suiteBuildInstructions(suiteOrigin: string): string {
  return [
    "adb reverse cannot redirect another build. Install the suite's build, which sends to the port adb reverse maps:",
    `  SPEELY_NATIVE_PLATFORM=android SPEELY_API_ORIGIN=${suiteOrigin} npx tsx scripts/build/native-debug.ts`,
    '  android/gradlew -p android :app:assembleDebug',
    '  adb install -r android/app/build/outputs/apk/debug/app-debug.apk',
    'If adb install reports INSTALL_FAILED_UPDATE_INCOMPATIBLE, the installed build is signed differently; uninstalling it erases its on-device data.',
  ].join('\n');
}

function refusalMessage(
  verdict: InstalledOriginRefusal,
  { suiteOrigin, instructions }: InstalledOriginExpectation,
): string {
  switch (verdict.type) {
    case 'other':
      return `The installed Speely app is built for ${verdict.builtOrigin}, not the suite's ${suiteOrigin}, so no test ran.\n${instructions}`;
    case 'unknown':
      return `Cannot tell which server the installed Speely app talks to (${verdict.reason}); no test ran.\n${instructions}`;
    default: {
      const unhandled: never = verdict;
      return unhandled;
    }
  }
}

async function unzipEntries(apkPath: string, entries: string): Promise<string> {
  const { stdout } = await execFileAsync('unzip', ['-p', apkPath, entries], {
    timeout: unzipTimeoutMs,
    maxBuffer: webBundleMaxBytes,
  });
  return stdout;
}

async function locateBaseApk(runAdb: RunAdb): Promise<string> {
  let pmPathOutput: string;
  try {
    pmPathOutput = (await runAdb('shell', 'pm', 'path', speelyPackage)).stdout;
  } catch (error) {
    throw new Error(
      `${speelyPackage} is not installed on the admitted phone: ${failedCommandOutput(error).trim()}`,
      { cause: error },
    );
  }

  const devicePath = baseApkPath(pmPathOutput);
  if (!devicePath) throw new Error(`pm path ${speelyPackage} named no base.apk`);
  return devicePath;
}

/** Pulls the installed base APK to a temporary file, reads it, and removes it. */
async function readPulledBaseApk<Contents>(
  runAdb: RunAdb,
  devicePath: string,
  read: (apkPath: string) => Promise<Contents>,
): Promise<Contents> {
  const directory = await mkdtemp(join(tmpdir(), 'speely-installed-apk-'));
  try {
    const apkPath = join(directory, 'base.apk');
    await runAdb('pull', devicePath, apkPath);
    return await read(apkPath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function pullInstalledAppFiles(
  runAdb: RunAdb,
  devicePath: string,
): Promise<InstalledAppFiles> {
  return readPulledBaseApk(runAdb, devicePath, async apkPath => ({
    capacitorConfigJson: await unzipEntries(apkPath, capacitorConfigEntry),
    webBundleScripts: await unzipEntries(apkPath, webBundleEntries),
  }));
}

/** The build evidence native-debug.ts wrote into the installed APK: which web and Android sources it was built from. */
export async function readInstalledBuildEvidence(
  runAdb: RunAdb,
): Promise<{ web: unknown; android: unknown }> {
  const devicePath = await locateBaseApk(runAdb);
  return readPulledBaseApk(runAdb, devicePath, async apkPath => ({
    web: JSON.parse(await unzipEntries(apkPath, webBuildEvidenceEntry)),
    android: JSON.parse(await unzipEntries(apkPath, androidBuildEvidenceEntry)),
  }));
}

/** A missing host tool is not the app's fault: say so instead of advising a reinstall that erases data. */
async function assertUnzipAvailable(): Promise<void> {
  try {
    await execFileAsync('unzip', ['-v'], { timeout: unzipTimeoutMs });
  } catch (error) {
    throw new Error(
      'The device suite reads the installed APK with unzip, which is not on PATH; install unzip and rerun. No test ran.',
      { cause: error },
    );
  }
}

/** Run one step of reading the installed app; its failure means the app's target is unknown. */
async function readOrRefuse<Contents>(
  step: () => Promise<Contents>,
  expectation: InstalledOriginExpectation,
): Promise<Contents> {
  try {
    return await step();
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'its APK could not be read';
    throw new Error(refusalMessage({ type: 'unknown', reason }, expectation), { cause: error });
  }
}

/** Refuse before any test when the installed app would send its requests anywhere but the suite's origin. */
export async function assertInstalledAppTargets(
  runAdb: RunAdb,
  suiteOrigin: string,
  instructions: string = suiteBuildInstructions(suiteOrigin),
): Promise<void> {
  const expectation = { suiteOrigin, instructions };
  const devicePath = await readOrRefuse(() => locateBaseApk(runAdb), expectation);
  await assertUnzipAvailable();
  const files = await readOrRefuse(() => pullInstalledAppFiles(runAdb, devicePath), expectation);

  const verdict = judgeInstalledOrigin(files, suiteOrigin);
  if (verdict.type !== 'suite') throw new Error(refusalMessage(verdict, expectation));
}
