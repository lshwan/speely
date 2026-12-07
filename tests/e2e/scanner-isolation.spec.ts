import { test, expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { showSignUp } from './helpers/registration';

const exec = promisify(execFile);

test('source secret scan does not reload the development page or discard signup input', async ({
  page,
}) => {
  test.skip(
    process.env.SPEELY_SECRET_SCAN_E2E !== '1',
    'Opt-in real source scanner isolation check',
  );
  test.setTimeout(120000);

  await page.goto('/');
  await showSignUp(page);

  const name = page.getByLabel('이름', { exact: true });
  await name.fill('스캐너 격리 시험');

  await page.getByLabel('이메일', { exact: true }).fill('scanner-isolation@example.test');
  await page.getByLabel('비밀번호', { exact: true }).fill('synthetic-password-123!');

  let navigations = 0;

  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) navigations++;
  });

  const scan = await exec('python3', ['security/scan-secrets.py'], {
    timeout: 90000,
    maxBuffer: 1000000,
  }).then(
    () => 0,
    error => Number(error.code) || 1,
  );
  // Allow Vite's watcher debounce and reconnect to surface while retaining input.
  await page.waitForTimeout(2000);

  expect(navigations).toBe(0);
  expect(scan).toBe(0);
  await expect(name).toHaveValue('스캐너 격리 시험');

  await expect(page.getByLabel('이메일', { exact: true })).toHaveValue(
    'scanner-isolation@example.test',
  );
  await expect(page.getByLabel('비밀번호', { exact: true })).toHaveValue('synthetic-password-123!');
});
