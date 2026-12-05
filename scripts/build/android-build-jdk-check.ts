import { resolveAndroidBuildJdk } from './android-build-jdk';

// Prints the JDK home the Android build runs on, for the staging run's checks before it creates anything;
// refuses, exiting 1, when neither JAVA_HOME nor Android Studio's bundled JDK is one Gradle accepts.

const androidBuildJdk = await resolveAndroidBuildJdk(process.env);
switch (androidBuildJdk.type) {
  case 'accepted':
    console.error(
      `the Android build runs on Java ${androidBuildJdk.javaVersion} from ${androidBuildJdk.source}`,
    );
    console.log(androidBuildJdk.javaHome);
    break;
  case 'refused':
    console.error(androidBuildJdk.message);
    process.exitCode = 1;
    break;
  default: {
    const unhandled: never = androidBuildJdk;
    throw new Error(`unhandled JDK verdict ${String(unhandled)}`);
  }
}
