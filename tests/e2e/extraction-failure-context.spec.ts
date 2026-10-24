import { test, expect, type Request } from '@playwright/test';
import { expectOnlyErasureMetadata } from './helpers/local-only-requests';
import { submitRegistration } from './helpers/registration';
import { extractedRow, routeJevExtraction } from './helpers/jev-extraction';

test('failed section keeps its source on the device, renders as text, and clears when source changes', async ({
  page,
}) => {
  // Extraction double exercises the actual batch error/UI/API boundary, not extraction quality.
  await routeJevExtraction(page, (_text, call) =>
    call === 1
      ? {
          status: 200,
          transactions: [
            extractedRow({
              issuer: '합성카드',
              merchant: '첫 원문',
              amount: 5000,
              amountText: '5000원',
              date: '2026-10-01',
              time: null,
            }),
          ],
        }
      : {
          status: 503,
          error:
            'Jev로 내역을 읽지 못했어요. 원문은 유지됩니다. 잠시 후 다시 시도하거나 직접 입력하세요.',
        },
  );

  await page.goto('/');
  await page.getByLabel('이름', { exact: true }).fill('읽기 실패 시험');

  await page
    .getByLabel('이메일', { exact: true })
    .fill(`failed-source-${crypto.randomUUID()}@example.test`);

  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  const bodies: Request[] = [];

  page.on('request', request => {
    if (request.postData()) bodies.push(request);
  });

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const raw = '첫 원문 5000원\n\n<img src=x onerror=alert(1)> 비공개 두 번째 원문';
  await page.getByLabel('카드 사용 원문').fill(raw);
  await page.getByLabel('읽은 뒤 Jev로 분류 제안 받기', { exact: true }).uncheck();
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('2/2번째');
  await expect(page.getByRole('alert')).toContainText('원문은 유지됩니다');
  const context = page.getByRole('region', { name: '읽지 못한 원문 확인' });

  await expect(context).toBeVisible();
  await context.getByText('읽지 못한 원문 보기', { exact: true }).click();

  await expect(context.locator('pre')).toHaveText(raw.split('\n\n')[1]);
  await expect(context.locator('img')).toHaveCount(0);

  await expect(page.locator('.draft')).toHaveCount(0);
  await expect(page.getByLabel('카드 사용 원문')).toHaveValue(raw);

  const me = await (await page.request.get('/api/me')).json();
  expect(
    await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json(),
  ).toEqual([]);
  const extractionRequests = bodies.filter(
    request => new URL(request.url()).pathname === '/api/extraction/read',
  );
  expect(extractionRequests.map(request => request.postDataJSON())).toEqual(
    raw.split(/(?<=\n\n)/).map(text => ({ text: text.trim() })),
  );
  expectOnlyErasureMetadata(bodies.filter(request => !extractionRequests.includes(request)));
  await page.screenshot({
    path: `reports/extraction-failure-context-timeout-${test.info().project.name}.png`,
  });

  await page.getByLabel('카드 사용 원문').fill('수정한 원문');
  await expect(context).toHaveCount(0);
});
