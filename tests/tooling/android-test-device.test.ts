import { afterEach, expect, it, vi } from 'vitest';
import { androidTestDevice } from '../../scripts/device/android/android-test-device';

afterEach(() => vi.unstubAllEnvs());

it('rejects another emulator before querying OS or admitting any fixture setup', async () => {
  vi.stubEnv('SPEELY_ANDROID_AVD', 'Speely_Test_API36_16K');
  const read = vi.fn(async () => ({ stdout: 'Personal_Phone\r\nOK\r\n' }));
  await expect(androidTestDevice(read)).rejects.toThrow('Expected dedicated AVD');
  expect(read).toHaveBeenCalledTimes(1);
});

it('rejects the right AVD name with the wrong page size', async () => {
  vi.stubEnv('SPEELY_ANDROID_AVD', 'Speely_Test_API36_16K');
  const read = vi
    .fn()
    .mockResolvedValueOnce({ stdout: 'Speely_Test_API36_16K\r\nOK\r\n' })
    .mockResolvedValueOnce({ stdout: '36\n' })
    .mockResolvedValueOnce({ stdout: '4096\n' });
  await expect(androidTestDevice(read)).rejects.toThrow('Unexpected emulator SDK/page size');
});

it('reports measured SDK and page size rather than inferring them from the profile name', async () => {
  vi.stubEnv('SPEELY_ANDROID_AVD', 'Speely_Test_API36_16K');
  const read = vi
    .fn()
    .mockResolvedValueOnce({ stdout: 'Speely_Test_API36_16K\r\nOK\r\n' })
    .mockResolvedValueOnce({ stdout: '36\n' })
    .mockResolvedValueOnce({ stdout: '16384\n' });
  expect(await androidTestDevice(read)).toEqual({
    avd: 'Speely_Test_API36_16K',
    sdk: 36,
    pageSize: 16384,
  });
});
