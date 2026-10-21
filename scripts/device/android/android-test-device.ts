/** Only explicitly named project-owned AVDs may receive synthetic fixtures. */
export async function androidTestDevice(
  runAdb: (...args: string[]) => Promise<{ stdout: string }>,
) {
  const profiles: Record<string, { sdk: string; pageSize: number }> = {
    Speely_Test_API34: { sdk: '34', pageSize: 4096 },
    Speely_Test_API35: { sdk: '35', pageSize: 4096 },
    Speely_Test_API36_16K: { sdk: '36', pageSize: 16384 },
    Speely_Test_API36_16K_Table: { sdk: '36', pageSize: 16384 },
  };

  const requested = process.env.SPEELY_ANDROID_AVD ?? 'Speely_Test_API35';

  const expected = profiles[requested];
  if (!expected) throw new Error('Unknown dedicated Android test profile');

  const name = (await runAdb('emu', 'avd', 'name')).stdout.split(/\r?\n/)[0];
  if (name !== requested)
    throw new Error(`Expected dedicated AVD ${requested}; no test mutations performed`);
  const sdk = (await runAdb('shell', 'getprop', 'ro.build.version.sdk')).stdout.trim();
  const pageSize = Number((await runAdb('shell', 'getconf', 'PAGE_SIZE')).stdout.trim());

  if (sdk !== expected.sdk || pageSize !== expected.pageSize)
    throw new Error(`Unexpected emulator SDK/page size: ${sdk}/${pageSize}`);

  return { avd: name, sdk: Number(sdk), pageSize };
}
