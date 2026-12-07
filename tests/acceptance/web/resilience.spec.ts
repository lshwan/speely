import AxeBuilder from '@axe-core/playwright';
import { authForm, openSettings, openTab, signUp } from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';
import { recordManually } from '../../device/helpers/ledger-screens';
import { expect, test } from '../helpers/acceptance-test';
import { sendOfflineRecordOnce } from '../scenarios/ledger';
import { signUpOnTwoBrowsers } from '../helpers/device-pair';

// Recovery after the browser loses its connection, and the accessibility of every signed-in screen as deployed.

const axeRuleTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const ledgerTabs = ['나의 다이어리', '소비 내역', '분류 확인', '함께 쓰기', '소비 이야기'] as const;

async function axeViolations(device: Device, screen: string): Promise<string[]> {
  const results = await new AxeBuilder({ page: device.page() }).withTags(axeRuleTags).analyze();
  return results.violations.flatMap(violation =>
    violation.nodes.map(node => `${screen}: ${violation.id} at ${node.target.join(' ')}`),
  );
}

test('[W23] keeps a record saved while the browser is offline and sends it exactly once on reconnect, alongside what another browser recorded meanwhile', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const account = accounts.create('오프라인 기록');
  const devices = await signUpOnTwoBrowsers({ onWeb, openWeb }, account);
  const offlineContext = onWeb.page().context();
  await sendOfflineRecordOnce(devices, {
    account,
    whileOffline: async work => {
      await offlineContext.setOffline(true);
      try {
        await work();
      } finally {
        await offlineContext.setOffline(false);
      }
    },
  });
});

test('[W24] the sign-in and sign-up screens and every signed-in screen pass the WCAG 2.2 AA checks as deployed', async ({
  onWeb,
  accounts,
}) => {
  const page = onWeb.page();
  await expect(authForm(page)).toBeVisible();
  const violations = await axeViolations(onWeb, '로그인');
  await onWeb.press(page.getByRole('tab', { name: '가입', exact: true }));
  await expect(page.getByRole('button', { name: '내 가계부 만들기', exact: true })).toBeVisible();
  violations.push(...(await axeViolations(onWeb, '가입')));
  const account = accounts.create('접근성 확인');
  await signUp(onWeb, account);
  await recordManually(onWeb, {
    merchant: '접근성 카페',
    issuer: '시험카드',
    amountWon: 4100,
    category: '카페',
  });

  for (const tab of ledgerTabs) {
    await openTab(onWeb, tab);
    violations.push(...(await axeViolations(onWeb, tab)));
  }
  await openSettings(onWeb);
  violations.push(...(await axeViolations(onWeb, '설정')));
  expect(violations).toEqual([]);
});
