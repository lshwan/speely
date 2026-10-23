import { z } from 'zod';
import { signUp } from '../../device/helpers/account-screens';
import { expect, test } from '../helpers/acceptance-test';

const modelPath = '/models/extractor.gguf';

test('[W01] serves the app with its security headers and health, installs the offline shell, and hands the model only to a signed-in account', async ({
  page,
  request,
  onWeb,
  accounts,
}) => {
  const health = await request.get('/api/health');
  expect(health.status()).toBe(200);
  expect(z.object({ ok: z.literal(true) }).parse(await health.json()).ok).toBe(true);

  const index = await request.get('/');
  expect(index.status()).toBe(200);
  const headers = index.headers();
  expect(headers['content-type']).toContain('text/html');
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).toContain("object-src 'none'");
  expect(headers['strict-transport-security']).toContain('max-age=');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['cross-origin-opener-policy']).toBe('same-origin');
  expect(headers['cache-control']).toBe('no-store');

  expect((await request.get('/api/me')).status()).toBe(401);
  expect((await request.head(modelPath)).status()).toBe(401);

  // The shell worker installs on the first visit and controls the page after a reload.
  const shellScript = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.scriptURL ?? '';
  });
  expect(new URL(shellScript).origin).toBe(new URL(page.url()).origin);
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

  // A HEAD reserves no download budget: it shows the deployment holds the design model.
  await signUp(onWeb, accounts.create('모델 확인'));
  const model = await page.request.head(modelPath);
  expect(model.status()).toBe(200);
  expect(Number(model.headers()['content-length'])).toBeGreaterThan(0);
});
