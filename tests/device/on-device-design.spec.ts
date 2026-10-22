import { expect } from '@playwright/test';
import { performance } from 'node:perf_hooks';
import { dashboardSchema } from '../../domain/contracts';
import { sameDesignContent } from '../../domain/design-equality';
import { newDesignTexts } from '../../domain/jev-design-guard';
import { signUp, syntheticAccount, waitForStart } from './helpers/account-screens';
import { sampleAppMemoryDuring } from './helpers/app-memory';
import {
  deviceModelSizeBytes,
  installedModelSizeBytes,
  removeInstalledModel,
} from './helpers/device-model';
import { deviceServerPort, modelProxyPort } from './helpers/device-settings';
import type { Device } from './helpers/devices';
import { seoulToday } from './helpers/ledger-screens';
import { saveDiary, startEditing } from './helpers/diary-screens';
import { redirectPhoneApi, test as deviceTest } from './helpers/phone-session';
import {
  startRecordingProxy,
  type ProxiedRequest,
  type RecordingProxy,
} from './helpers/recording-proxy';
import { jevMerchantsToday, reservedModelBytes, savedDashboards } from './helpers/test-ledger';

// Opt-in (SPEELY_DEVICE_MODEL=1, see playwright.device.config.ts): the phone downloads the real model from the suite
// server, which asks the real Jev to guard the request and review the generated text. The phone's API goes through a
// recording proxy, because its requests are native (CapacitorHttp) and page.route never sees them.

const modelPath = '/models/extractor.gguf';
// Far enough into the file to be a real transfer, far short of all of it.
const interruptAfterBytes = 64 * 1024 * 1024;
const onDeviceDesignTimeoutMs = 40 * 60 * 1000;
const downloadFailureTimeoutMs = 5 * 60 * 1000;
// The whole model download over USB, then loading it and generating on the phone.
const designTimeoutMs = 25 * 60 * 1000;

const designRequest = '복숭아 테마와 손글씨 글꼴로 바꾸고 제목을 봄 소비 다이어리로 해 줘';
const downloadFailure = '모델을 설치하지 못했어요. 연결과 저장 공간을 확인해 주세요.';
const designApplied = '디자인을 만들었어요. 확인하고 저장하세요.';

const test = deviceTest.extend<{ modelProxy: RecordingProxy }>({
  modelProxy: async ({ phone }, provideProxy) => {
    const proxy = await startRecordingProxy({ port: modelProxyPort, serverPort: deviceServerPort });
    try {
      const redirect = await redirectPhoneApi(phone, modelProxyPort);
      try {
        await removeInstalledModel(phone.adb);
        await phone.relaunch();
        await provideProxy(proxy);
      } finally {
        await redirect.restore();
        await phone.relaunch();
      }
    } finally {
      await proxy.close();
    }
  },
});

type DesignCalls = {
  guards: ProxiedRequest[];
  downloads: ProxiedRequest[];
  reviews: ProxiedRequest[];
};

function designCalls(requests: ReadonlyArray<ProxiedRequest>): DesignCalls {
  const inOrder = [...requests].sort((left, right) => left.startedAtMs - right.startedAtMs);
  return {
    guards: inOrder.filter(
      request => request.method === 'POST' && request.path.endsWith('/design/guard'),
    ),
    downloads: inOrder.filter(request => request.method === 'GET' && request.path === modelPath),
    reviews: inOrder.filter(
      request => request.method === 'POST' && request.path.endsWith('/design/review'),
    ),
  };
}

function durationMs(request: ProxiedRequest): number {
  return Math.round(request.finishedAtMs - request.startedAtMs);
}

async function requestDesign(device: Device, request: string): Promise<void> {
  const page = device.page();
  await page.getByRole('textbox', { name: '원하는 다이어리 디자인', exact: true }).fill(request);
  await device.press(page.getByRole('button', { name: '디자인 생성', exact: true }));
}

test('downloads the model again after an interrupted download, designs the diary on the phone behind the Jev guard and review, and keeps the design after a restart', async ({
  onPhone,
  phone,
  modelProxy,
}, testInfo) => {
  test.setTimeout(onDeviceDesignTimeoutMs);
  const page = () => onPhone.page();
  const account = syntheticAccount('기기 디자인');
  await signUp(onPhone, account);
  await startEditing(onPhone);
  await saveDiary(onPhone);
  const [baseline] = savedDashboards(phone.settings.databasePath, account.email);
  // Every real Jev call counts in the account's Seoul-day quota; a 200 from review alone can mean Jev was skipped.
  const jevQuotaDay = seoulToday();
  const jevRequestsBefore = jevMerchantsToday(phone.settings.databasePath, account.email);

  modelProxy.interruptNextResponse({ path: modelPath, afterBytes: interruptAfterBytes });
  await requestDesign(onPhone, designRequest);
  await expect(page().getByRole('alert').filter({ hasText: downloadFailure })).toBeVisible({
    timeout: downloadFailureTimeoutMs,
  });
  await expect.poll(() => designCalls(modelProxy.requests()).downloads.length).toBe(1);
  const [interrupted] = designCalls(modelProxy.requests()).downloads;
  expect(interrupted.outcome).toBe('interrupted');
  expect(interrupted.responseBytes).toBeGreaterThanOrEqual(interruptAfterBytes);
  expect(interrupted.responseBytes).toBeLessThan(deviceModelSizeBytes);
  expect(await installedModelSizeBytes(phone.adb)).toBeUndefined();
  // Capacitor may log the native install's rejection; nothing else may reach the console.
  expect(phone.takePageErrors().filter(text => !text.includes(downloadFailure))).toEqual([]);

  const retriedAtMs = performance.now();
  const appMemory = await sampleAppMemoryDuring(phone.adb, async () => {
    await requestDesign(onPhone, designRequest);
    await expect(page().getByRole('status').filter({ hasText: designApplied })).toBeVisible({
      timeout: designTimeoutMs,
    });
  });
  const appliedAfterMs = Math.round(performance.now() - retriedAtMs);
  await saveDiary(onPhone);

  await expect.poll(() => designCalls(modelProxy.requests()).reviews.length).toBe(1);
  const { guards, downloads, reviews } = designCalls(modelProxy.requests());
  expect(guards.map(guard => guard.status)).toEqual([200, 200]);
  expect(downloads).toHaveLength(2);
  const [, completed] = downloads;
  expect(completed).toMatchObject({
    status: 200,
    outcome: 'completed',
    responseBytes: deviceModelSizeBytes,
  });
  expect(await installedModelSizeBytes(phone.adb)).toBe(deviceModelSizeBytes);
  const [review] = reviews;
  expect(review.status).toBe(200);
  // Guard, then the device model, then review: the retry's guard answered before its download began.
  expect(guards[1].finishedAtMs).toBeLessThanOrEqual(completed.startedAtMs);
  expect(review.startedAtMs).toBeGreaterThanOrEqual(completed.finishedAtMs);

  const saved = savedDashboards(phone.settings.databasePath, account.email);
  expect(saved).toHaveLength(1);
  expect(saved[0].revision).toBe(baseline.revision + 1);
  const design = dashboardSchema.parse(saved[0].document);
  const baselineDesign = dashboardSchema.parse(baseline.document);
  expect(sameDesignContent(baselineDesign, design)).toBe(false);
  // Both guards ask Jev; review asks it only when the design adds text (reviewDesignTexts skips Jev otherwise).
  const reviewedNewTexts = newDesignTexts(baselineDesign, design).length > 0;
  const jevRequests =
    jevMerchantsToday(phone.settings.databasePath, account.email) - jevRequestsBefore;
  // Past Seoul midnight the count is the new day's, and the server has pruned the old day's row.
  expect(seoulToday(), 'the run crossed Seoul midnight; rerun').toBe(jevQuotaDay);
  expect(jevRequests).toBe(reviewedNewTexts ? 3 : 2);
  expect(appMemory.samples).toBeGreaterThan(0);

  await phone.relaunch();
  expect(await waitForStart(onPhone)).toBe('signed-in');
  await startEditing(onPhone);
  await expect(page().getByRole('combobox', { name: '테마', exact: true })).toHaveValue(
    design.theme,
  );
  await expect(page().getByRole('combobox', { name: '글꼴', exact: true })).toHaveValue(
    design.font,
  );
  await expect(page().getByRole('heading', { level: 1, name: design.title })).toBeVisible();

  // Evidence, not thresholds: how long each step took on this phone and how much memory the app reached.
  await testInfo.attach('on-device-design-evidence', {
    contentType: 'application/json',
    body: JSON.stringify(
      {
        interruptedDownload: {
          responseBytes: interrupted.responseBytes,
          durationMs: durationMs(interrupted),
        },
        completedDownload: {
          responseBytes: completed.responseBytes,
          durationMs: durationMs(completed),
          isRangeRequest: completed.isRangeRequest,
        },
        reservedModelBytes: reservedModelBytes(phone.settings.databasePath, account.email),
        guardLatencyMs: durationMs(guards[1]),
        modelLoadAndGenerationMs: Math.round(review.startedAtMs - completed.finishedAtMs),
        reviewLatencyMs: durationMs(review),
        jevRequests,
        reviewAskedJev: reviewedNewTexts,
        retryToAppliedMs: appliedAfterMs,
        appMemory,
        design: {
          theme: design.theme,
          font: design.font,
          widgets: design.widgets.length,
          themeChanged: design.theme !== baselineDesign.theme,
          fontChanged: design.font !== baselineDesign.font,
          titleChanged: design.title !== baselineDesign.title,
        },
      },
      null,
      2,
    ),
  });
});
