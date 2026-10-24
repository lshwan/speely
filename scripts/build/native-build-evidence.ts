import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';

const exec = promisify(execFile);

/** At the root of the debug APK's assets, written by android/app/build.gradle on every debug build. */
export const androidBuildEvidenceFile = 'speely-native-build.json';

/**
 * Sources the APK is built from: the Android project, the committed capacitor config the build derives from, and
 * the postinstall patch (with the fixtures it checks against) that rewrites plugin Java compiled into the APK.
 */
const androidSourceRoots = [
  'android',
  'capacitor.config.json',
  'scripts/build/patch-native.mjs',
  'scripts/build/native-patches',
] as const;

/** Tests that never reach the APK. */
const androidSourceExclusions = ['android/app/src/test/', 'android/app/src/androidTest/'] as const;

const androidBuildEvidenceSchema = z.object({
  version: z.literal(1),
  sourceSha256: z.record(z.string(), z.string()),
});

/** The SHA-256 of each Android source git would track, as the files read now. */
async function androidSourceHashes(root = process.cwd()): Promise<Record<string, string>> {
  // Untracked, unignored files too: Gradle compiles them, and the clean tree a suite runs from has none.
  const { stdout } = await exec(
    'git',
    [
      '-C',
      root,
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      ...androidSourceRoots,
    ],
    { encoding: 'utf8' },
  );
  const files = stdout
    .split('\0')
    .filter(file => file !== '')
    .filter(file => !androidSourceExclusions.some(exclusion => file.startsWith(exclusion)))
    .sort();
  const hashes = await Promise.all(
    files.map(async file => ({ file, sha256: await fileSha256(resolve(root, file)) })),
  );
  return Object.fromEntries(
    hashes.flatMap(({ file, sha256 }) => (sha256 === undefined ? [] : [[file, sha256]])),
  );
}

/** Undefined for a tracked file deleted from the tree: the build goes on, and the tree no longer matches. */
async function fileSha256(path: string): Promise<string | undefined> {
  try {
    return createHash('sha256')
      .update(await readFile(path))
      .digest('hex');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/** A git archive (the staging rehearsal's previous release) has no index to list its sources from. */
async function isRepositoryTopLevel(root: string): Promise<boolean> {
  try {
    const { stdout } = await exec('git', ['-C', root, 'rev-parse', '--show-prefix'], {
      encoding: 'utf8',
    });
    return stdout.trim() === '';
  } catch {
    // Not inside any git repository.
    return false;
  }
}

/**
 * Writes the Android sources' hashes into the build's generated assets as the build reads them. Outside a checkout's
 * top level it writes none and removes an earlier build's, so such an APK never counts as built from a tree.
 */
export async function writeAndroidBuildEvidence(
  assetsDirectory: string,
  root = process.cwd(),
): Promise<'written' | 'not-a-checkout'> {
  const path = resolve(root, assetsDirectory, androidBuildEvidenceFile);
  await rm(path, { force: true });
  if (!(await isRepositoryTopLevel(root))) return 'not-a-checkout';
  await mkdir(resolve(root, assetsDirectory), { recursive: true });
  await writeFile(
    path,
    JSON.stringify(
      {
        version: 1,
        createdAt: new Date().toISOString(),
        scope:
          'tracked and untracked, non-ignored Android sources, capacitor.config.json and the native postinstall patch; not native libraries or the toolchain',
        sourceSha256: await androidSourceHashes(root),
      },
      null,
      2,
    ) + '\n',
  );
  return 'written';
}

/** Throws, naming each file that differs, unless the recorded Android sources are this tree's. */
export async function verifyRecordedAndroidBuildEvidence(
  recorded: unknown,
  root = process.cwd(),
): Promise<void> {
  const parsed = androidBuildEvidenceSchema.safeParse(recorded);
  if (!parsed.success) throw new Error('Missing or invalid Android build evidence');
  const current = await androidSourceHashes(root);
  const recordedHashes = parsed.data.sourceSha256;
  const changed = [...new Set([...Object.keys(current), ...Object.keys(recordedHashes)])]
    .filter(file => current[file] !== recordedHashes[file])
    .sort();
  if (changed.length > 0)
    throw new Error(`Android build differs from current source: ${changed.join(', ')}`);
}
