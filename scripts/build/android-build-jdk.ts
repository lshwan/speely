import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** The JDK Android Studio bundles on macOS: the one the Android build is known to work with. */
export const androidStudioJdkHome = '/Applications/Android Studio.app/Contents/jbr/Contents/Home';

// Capacitor's Android sources compile as Java 21; Gradle 8.11 (android/gradle/wrapper) runs on Java 23 at most.
const oldestAcceptedJavaVersion = 21;
const newestAcceptedJavaVersion = 23;

export type JdkSource = 'JAVA_HOME' | 'Android Studio';

/** A JDK the build could use, with the text of its `release` file, or undefined when that was unreadable. */
export type JdkCandidate = {
  readonly source: JdkSource;
  readonly javaHome: string;
  readonly releaseFileText: string | undefined;
};

export type AndroidBuildJdk =
  | { type: 'accepted'; source: JdkSource; javaHome: string; javaVersion: number }
  | { type: 'refused'; message: string };

/** The major Java version a JDK's `release` file names (`JAVA_VERSION="21.0.6"`, or `"1.8.0_292"` for 8). */
export function parseJavaMajorVersion(releaseFileText: string): number | undefined {
  const match = /^JAVA_VERSION="(\d+)(?:\.(\d+))?/m.exec(releaseFileText);
  if (!match) return undefined;
  const [, leading, following] = match;
  if (leading === '1' && following !== undefined) return Number(following);
  return Number(leading);
}

function isAcceptedJavaVersion(javaVersion: number): boolean {
  return javaVersion >= oldestAcceptedJavaVersion && javaVersion <= newestAcceptedJavaVersion;
}

function describeRejectedCandidate(candidate: JdkCandidate): string {
  const name =
    candidate.source === 'JAVA_HOME'
      ? `JAVA_HOME (${candidate.javaHome})`
      : `Android Studio's JDK (${candidate.javaHome})`;
  if (candidate.releaseFileText === undefined) return `${name} is missing`;
  const javaVersion = parseJavaMajorVersion(candidate.releaseFileText);
  if (javaVersion === undefined) return `${name} names no Java version`;
  return `${name} is Java ${javaVersion}`;
}

/** The first candidate whose Java version the Android build accepts, or a refusal naming each and the fix. */
export function chooseAndroidBuildJdk(candidates: ReadonlyArray<JdkCandidate>): AndroidBuildJdk {
  for (const candidate of candidates) {
    if (candidate.releaseFileText === undefined) continue;
    const javaVersion = parseJavaMajorVersion(candidate.releaseFileText);
    if (javaVersion !== undefined && isAcceptedJavaVersion(javaVersion))
      return {
        type: 'accepted',
        source: candidate.source,
        javaHome: candidate.javaHome,
        javaVersion,
      };
  }

  const acceptedRange = `Java ${oldestAcceptedJavaVersion}-${newestAcceptedJavaVersion}`;
  return {
    type: 'refused',
    message: `No JDK the Android build accepts (${acceptedRange}): ${candidates.map(describeRejectedCandidate).join('; ')}. Install Android Studio, whose bundled JDK the build uses, or set JAVA_HOME to a ${acceptedRange} JDK.`,
  };
}

async function readReleaseFile(javaHome: string): Promise<string | undefined> {
  try {
    return await readFile(join(javaHome, 'release'), 'utf8');
  } catch {
    // A missing or unreadable release file means no usable JDK at this path.
    return undefined;
  }
}

/** The JDKs to try, in order: the shell's JAVA_HOME, then Android Studio's bundled one. */
export async function readAndroidBuildJdkCandidates(locations: {
  javaHome: string | undefined;
  androidStudioJdkHome: string;
}): Promise<JdkCandidate[]> {
  const homes: Array<{ source: JdkSource; javaHome: string }> = [
    ...(locations.javaHome ? [{ source: 'JAVA_HOME' as const, javaHome: locations.javaHome }] : []),
    { source: 'Android Studio', javaHome: locations.androidStudioJdkHome },
  ];
  return Promise.all(
    homes.map(async home => ({ ...home, releaseFileText: await readReleaseFile(home.javaHome) })),
  );
}

/** The JDK `android/gradlew` should run on, for the environment's JAVA_HOME and this Mac's Android Studio. */
export async function resolveAndroidBuildJdk(
  environment: NodeJS.ProcessEnv,
): Promise<AndroidBuildJdk> {
  return chooseAndroidBuildJdk(
    await readAndroidBuildJdkCandidates({
      javaHome: environment.JAVA_HOME,
      androidStudioJdkHome,
    }),
  );
}
