import { request as playwrightRequest, type APIResponse } from '@playwright/test';
import { z } from 'zod';
import { signUp } from '../../device/helpers/account-screens';
import { signInByApi } from '../helpers/account-api';
import { tracedApi } from '../helpers/case-traces';
import { expect, test } from '../helpers/acceptance-test';

const modelPath = '/models/extractor.gguf';
// The first kilobyte only: every GET still reserves the whole file against the monthly budgets.
const firstKilobyte = 'bytes=0-1023';
const firstKilobyteBytes = 1024;
const ggufMagic = 'GGUF';
// Only this project downloads, so a run reserves two files of the deployment's global budget, not four.
const downloadingProject = 'desktop';
const ticketSchema = z.object({ token: z.string(), expiresInSeconds: z.number() });

async function expectModelStart(response: APIResponse): Promise<void> {
  expect(response.status()).toBe(206);
  expect(response.headers()['content-range']).toMatch(/^bytes 0-1023\/\d+$/);
  const body = await response.body();
  expect(body.length).toBe(firstKilobyteBytes);
  expect(body.subarray(0, ggufMagic.length).toString('latin1')).toBe(ggufMagic);
}

test('[W01] serves the app with its security headers and health, installs the offline shell, and hands the model only to a signed-in account or a native download ticket', async ({
  page,
  request,
  onWeb,
  accounts,
  target,
  traces,
}, testInfo) => {
  const anonymous = tracedApi(request, traces);
  const health = await anonymous.get('/api/health');
  expect(health.status()).toBe(200);
  expect(z.object({ ok: z.literal(true) }).parse(await health.json()).ok).toBe(true);

  const index = await anonymous.get('/');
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

  expect((await anonymous.get('/api/me')).status()).toBe(401);
  expect((await anonymous.head(modelPath)).status()).toBe(401);

  // The shell worker installs on the first visit and controls the page after a reload.
  const shellScript = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.scriptURL ?? '';
  });
  expect(new URL(shellScript).origin).toBe(new URL(page.url()).origin);
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

  // A HEAD reserves no download budget: it shows the deployment holds the design model.
  const account = accounts.create('모델 확인');
  await signUp(onWeb, account);
  const signedIn = tracedApi(page.request, traces);
  const model = await signedIn.head(modelPath);
  expect(model.status()).toBe(200);
  expect(Number(model.headers()['content-length'])).toBeGreaterThan(0);

  if (testInfo.project.name !== downloadingProject) return;

  // The web downloads with its session cookie, through the load balancer, a range at a time.
  await expectModelStart(await signedIn.get(modelPath, { headers: { range: firstKilobyte } }));

  // The native app downloads with a one-time ticket in a header and no cookie.
  const session = await signInByApi({ origin: target.origin, traces }, account);
  const noCookies = tracedApi(
    await playwrightRequest.newContext({ baseURL: target.origin }),
    traces,
  );
  try {
    const ticketResponse = await session.context.post('/api/model-download-ticket', {
      headers: session.writeHeaders,
    });
    expect(ticketResponse.status()).toBe(200);
    const { token } = ticketSchema.parse(await ticketResponse.json());
    const ticketed = { 'x-speely-download-token': token, range: firstKilobyte };
    await expectModelStart(await noCookies.get(modelPath, { headers: ticketed }));
    // The first GET spent it.
    expect((await noCookies.get(modelPath, { headers: ticketed })).status()).toBe(401);
  } finally {
    await noCookies.dispose();
    await session.context.dispose();
  }
});
