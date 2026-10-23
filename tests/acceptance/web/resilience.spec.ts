import AxeBuilder from '@axe-core/playwright';
import { openSettings, openTab, signIn, signUp } from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';
import { fillManualRecord, openImport, recordManually } from '../../device/helpers/ledger-screens';
import {
  expectLedgerViews,
  expectLedgerViewsOnBoth,
  recordedRow,
} from '../../device/helpers/ledger-views';
import { expect, test } from '../helpers/acceptance-test';

// Recovery after the browser loses its connection, and the accessibility of every signed-in screen as deployed.

const resendTimeoutMs = 30000;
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
  await signUp(onWeb, account);
  const online = await openWeb();
  await signIn(online, account);
  const snack = {
    merchant: '오프라인 분식',
    issuer: '오프라인카드',
    amountWon: 7300,
    category: '식비',
  };
  const bookstore = {
    merchant: '그동안 온라인 서점',
    issuer: '온라인카드',
    amountWon: 12000,
    category: '문화',
  };

  const offlineContext = onWeb.page().context();
  await offlineContext.setOffline(true);
  try {
    const dialog = await openImport(onWeb);
    await fillManualRecord(onWeb, snack);
    await onWeb.press(dialog.getByRole('button', { name: '기록 저장', exact: true }));
    await expect(dialog.getByRole('region', { name: '보관된 등록 요청' })).toContainText(
      '오프라인 분식 · 7,300원',
    );
    await recordManually(online, bookstore);
    // Nothing reached the server yet: the connected browser has only its own record.
    await expectLedgerViews(online, {
      state: { rows: [recordedRow(account.name, bookstore)] },
      viewer: account.name,
    });
  } finally {
    await offlineContext.setOffline(false);
  }

  await onWeb.restart();
  const dialog = await openImport(onWeb);
  await onWeb.press(dialog.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }));
  await expect(dialog).toBeHidden({ timeout: resendTimeoutMs });
  const rows = [recordedRow(account.name, snack), recordedRow(account.name, bookstore)];
  const devices = { actor: onWeb, observer: online };
  await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });

  // The resend used the stored request id, so another start finds nothing left to send and nothing doubles.
  await onWeb.restart();
  const reopened = await openImport(onWeb);
  await expect(reopened.getByRole('region', { name: '보관된 등록 요청' })).toHaveCount(0);
  await onWeb.press(reopened.getByRole('button', { name: '가져오기 닫기', exact: true }));
  await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });
});

test('[W24] the sign-up screen and every signed-in screen pass the WCAG 2.2 AA checks as deployed', async ({
  onWeb,
  accounts,
}) => {
  const violations = await axeViolations(onWeb, '가입');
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
