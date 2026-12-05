import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

/** The JDK Android Studio bundles on macOS: the one the Android build is known to work with. */
export const androidStudioJdkHome = '/Applications/Android Studio.app/Contents/jbr/Contents/Home';

// Capacitor's Android sources compile as Java 21; Gradle 8.11 (android/gradle/wrapper) runs on Java 23 at most.
const oldestAcceptedJavaVersion = 21;
const newestAcceptedJavaVersion = 23;

/** The macOS tool that names an installed JDK of a given version (`java_home -v 21`). */
const macosJavaHomeTool = '/usr/libexec/java_home';
const macosJavaHomeTimeoutMs = 10_000;

/** Where the Android build looks for a JDK, in the order it tries them. */
export const androidBuildJdkSources = ['JAVA_HOME', 'Android Studio', 'macOS java_home'] as const;

export type JdkSource = (typeof androidBuildJdkSources)[number];

/** Each source's JDK home, or undefined when that source names none on this Mac. */
export type JdkLocations = Readonly<Record<JdkSource, string | undefined>>;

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

function describeJdkSource(candidate: JdkCandidate): string {
  switch (candidate.source) {
    case 'JAVA_HOME':
      return `JAVA_HOME (${candidate.javaHome})`;
    case 'Android Studio':
      return `Android Studio's JDK (${candidate.javaHome})`;
    case 'macOS java_home':
      return `java_home -v ${oldestAcceptedJavaVersion}'s JDK (${candidate.javaHome})`;
    default: {
      const unhandled: never = candidate.source;
      throw new Error(`unhandled JDK source ${String(unhandled)}`);
    }
  }
}

function describeRejectedCandidate(candidate: JdkCandidate): string {
  const name = describeJdkSource(candidate);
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
    message: `No JDK the Android build accepts (${acceptedRange}): ${candidates.map(describeRejectedCandidate).join('; ')}. Set JAVA_HOME to a ${acceptedRange} JDK, or install Android Studio or a JDK ${oldestAcceptedJavaVersion}, then rerun.`,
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

/** The candidates the locations name, in `androidBuildJdkSources` order, each with its `release` file read. */
export async function readAndroidBuildJdkCandidates(
  locations: JdkLocations,
): Promise<JdkCandidate[]> {
  const homes = androidBuildJdkSources.flatMap(source => {
    const javaHome = locations[source];
    return javaHome ? [{ source, javaHome }] : [];
  });
  return Promise.all(
    homes.map(async home => ({ ...home, releaseFileText: await readReleaseFile(home.javaHome) })),
  );
}

const execFileAsync = promisify(execFile);

/** The JDK home `java_home -v 21` names, or undefined off macOS or when it names none. */
async function locateMacosJdk(): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(
      macosJavaHomeTool,
      ['-v', String(oldestAcceptedJavaVersion)],
      { timeout: macosJavaHomeTimeoutMs },
    );
    return stdout.trim() || undefined;
  } catch {
    // No java_home (not macOS) or no matching JDK: this source names none.
    return undefined;
  }
}

/** The JDK `android/gradlew` should run on, for the environment's JAVA_HOME and this Mac's installed JDKs. */
export async function resolveAndroidBuildJdk(
  environment: NodeJS.ProcessEnv,
): Promise<AndroidBuildJdk> {
  return chooseAndroidBuildJdk(
    await readAndroidBuildJdkCandidates({
      JAVA_HOME: environment.JAVA_HOME,
      'Android Studio': androidStudioJdkHome,
      'macOS java_home': await locateMacosJdk(),
    }),
  );
}
