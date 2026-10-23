import { expect, test } from '@playwright/test';
import { signIn, signOut, signUp, syntheticAccount } from '../device/helpers/account-screens';
import { webDevice } from '../device/helpers/devices';

// The minimal acceptance case staging runs until the full acceptance suite lands.
test('health answers, and a new synthetic account signs out and back in', async ({
  page,
  request,
}) => {
  const health = await request.get('/api/health');
  expect(health.status()).toBe(200);
  expect(await health.json()).toMatchObject({ ok: true });

  const device = webDevice(page);
  const account = syntheticAccount('인수 점검');
  await page.goto('/');
  await signUp(device, account);
  await signOut(device);
  await signIn(device, account);
});
