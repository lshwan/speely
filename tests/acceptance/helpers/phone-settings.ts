/** The adb binary the phone cases drive, from SPEELY_ADB or the PATH. */
export function phoneAdbPath(env: NodeJS.ProcessEnv): string {
  return env.SPEELY_ADB ?? 'adb';
}
