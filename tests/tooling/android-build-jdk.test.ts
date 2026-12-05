import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  chooseAndroidBuildJdk,
  parseJavaMajorVersion,
  readAndroidBuildJdkCandidates,
  type JdkCandidate,
} from '../../scripts/build/android-build-jdk';

// The JDK the staging run's Android builds run Gradle on: the shell's JAVA_HOME when Gradle accepts it,
// else Android Studio's bundled JDK, else the one macOS's `java_home -v 21` names, else a refusal before
// anything is built or created.

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function release(javaVersion: string): string {
  return `IMPLEMENTOR="Synthetic"\nJAVA_VERSION="${javaVersion}"\nOS_NAME="Darwin"\n`;
}

function javaHomeCandidate(releaseFileText: string | undefined): JdkCandidate {
  return { source: 'JAVA_HOME', javaHome: '/jdk/shell', releaseFileText };
}

function androidStudioCandidate(releaseFileText: string | undefined): JdkCandidate {
  return { source: 'Android Studio', javaHome: '/jdk/studio', releaseFileText };
}

function macosJavaHomeCandidate(releaseFileText: string | undefined): JdkCandidate {
  return { source: 'macOS java_home', javaHome: '/jdk/macos-21', releaseFileText };
}

describe('parseJavaMajorVersion', () => {
  it('reads the major version, including the 1.x form of Java 8', () => {
    expect(parseJavaMajorVersion(release('21.0.6'))).toBe(21);
    expect(parseJavaMajorVersion(release('17'))).toBe(17);
    expect(parseJavaMajorVersion(release('1.8.0_292'))).toBe(8);
    expect(parseJavaMajorVersion('IMPLEMENTOR="Synthetic"\n')).toBeUndefined();
  });
});

describe('chooseAndroidBuildJdk', () => {
  it("falls back to Android Studio's JDK when JAVA_HOME is a Java 17 Gradle rejects", () => {
    expect(
      chooseAndroidBuildJdk([
        javaHomeCandidate(release('17.0.12')),
        androidStudioCandidate(release('21.0.6')),
      ]),
    ).toEqual({
      type: 'accepted',
      source: 'Android Studio',
      javaHome: '/jdk/studio',
      javaVersion: 21,
    });
  });

  it('keeps a JAVA_HOME Gradle accepts', () => {
    expect(
      chooseAndroidBuildJdk([
        javaHomeCandidate(release('23.0.1')),
        androidStudioCandidate(release('21.0.6')),
      ]),
    ).toMatchObject({ type: 'accepted', source: 'JAVA_HOME', javaVersion: 23 });
  });

  it('passes over a JDK newer than the Gradle wrapper runs on', () => {
    expect(
      chooseAndroidBuildJdk([
        javaHomeCandidate(release('25')),
        androidStudioCandidate(release('21.0.6')),
      ]),
    ).toMatchObject({ type: 'accepted', source: 'Android Studio' });
  });

  it("takes the JDK macOS's java_home names when neither JAVA_HOME nor Android Studio's fits", () => {
    expect(
      chooseAndroidBuildJdk([
        javaHomeCandidate(release('17.0.12')),
        androidStudioCandidate(undefined),
        macosJavaHomeCandidate(release('21.0.5')),
      ]),
    ).toEqual({
      type: 'accepted',
      source: 'macOS java_home',
      javaHome: '/jdk/macos-21',
      javaVersion: 21,
    });
  });

  it('refuses in one line naming each JDK it tried and what to do', () => {
    const verdict = chooseAndroidBuildJdk([
      javaHomeCandidate(release('17.0.12')),
      androidStudioCandidate(undefined),
      macosJavaHomeCandidate(release('17.0.13')),
    ]);
    expect(verdict.type).toBe('refused');
    if (verdict.type !== 'refused') return;
    expect(verdict.message).toBe(
      "No JDK the Android build accepts (Java 21-23): JAVA_HOME (/jdk/shell) is Java 17; Android Studio's JDK (/jdk/studio) is missing; java_home -v 21's JDK (/jdk/macos-21) is Java 17. Set JAVA_HOME to a Java 21-23 JDK, or install Android Studio or a JDK 21, then rerun.",
    );
    expect(verdict.message).not.toContain('\n');
  });
});

describe('readAndroidBuildJdkCandidates', () => {
  it('reads each named JDK in the order sources are tried, a missing release file as undefined', async () => {
    const root = mkdtempSync(join(tmpdir(), 'speely-android-jdk-'));
    temporaryRoots.push(root);
    const shellJdk = join(root, 'shell-jdk');
    mkdirSync(shellJdk);
    writeFileSync(join(shellJdk, 'release'), release('17.0.12'));
    const studioJdk = join(root, 'Android Studio.app/Contents/jbr/Contents/Home');
    const macosJdk = join(root, 'zulu-21.jdk/Contents/Home');
    mkdirSync(macosJdk, { recursive: true });
    writeFileSync(join(macosJdk, 'release'), release('21.0.5'));

    expect(
      await readAndroidBuildJdkCandidates({
        'macOS java_home': macosJdk,
        'Android Studio': studioJdk,
        JAVA_HOME: shellJdk,
      }),
    ).toEqual([
      { source: 'JAVA_HOME', javaHome: shellJdk, releaseFileText: release('17.0.12') },
      { source: 'Android Studio', javaHome: studioJdk, releaseFileText: undefined },
      { source: 'macOS java_home', javaHome: macosJdk, releaseFileText: release('21.0.5') },
    ]);
    expect(
      await readAndroidBuildJdkCandidates({
        JAVA_HOME: undefined,
        'Android Studio': studioJdk,
        'macOS java_home': undefined,
      }),
    ).toEqual([{ source: 'Android Studio', javaHome: studioJdk, releaseFileText: undefined }]);
  });
});
