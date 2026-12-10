import { test, expect, type Page } from '@playwright/test';
import {
  authForm,
  annotateRunningTest,
  ensureSignedOut,
  openSettingsSection,
  openTab,
  signIn,
  signUp,
  syntheticAccount,
} from '../device/helpers/account-screens';
import { webDevice, type Device } from '../device/helpers/devices';
import { categoryAgreement } from '../../domain/jev-category';
import { deleteAccount, registerSyntheticAccount } from './helpers/ledger-accounts';

// The device suites start each case with ensureSignedOut from whatever screen the last case left.
test('a case starting on a ledger whose account the last case deleted reaches the sign-in form', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '지난 사례 계정');
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: '소비 가져오기', exact: true }).first(),
  ).toBeVisible();
  await deleteAccount(page.request, account);

  await ensureSignedOut(webDevice(page), annotateRunningTest);

  await expect(authForm(page)).toBeVisible();
});

test('a case starting on a live session signs it out', async ({ page }) => {
  await registerSyntheticAccount(page.request, '살아 있는 세션');
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: '소비 가져오기', exact: true }).first(),
  ).toBeVisible();

  await ensureSignedOut(webDevice(page), annotateRunningTest);

  await expect(authForm(page)).toBeVisible();
  await page.reload();
  await expect(authForm(page)).toBeVisible();
});

test('a case starting on the connection-error screen restarts the app and records the restart on the test', async ({
  page,
}, testInfo) => {
  await page.setContent('<button>연결 다시 시도</button>');
  const device: Device = {
    ...webDevice(page),
    restart: async () => {
      await page.setContent(
        '<div class="auth-form"><form><input aria-label="이메일" /></form></div>',
      );
    },
  };

  await ensureSignedOut(device, annotateRunningTest);

  await expect(authForm(page)).toBeVisible();
  expect(testInfo.annotations).toContainEqual({
    type: 'connection-error-restart',
    description: 'web restart 1',
  });
});

// The last case may leave a signed-in device on a page without the import action.
const pagesLeftByTheLastCase = [
  { name: '함께 쓰기', open: (device: Device) => openTab(device, '함께 쓰기') },
  {
    name: 'a settings sub-screen',
    open: (device: Device) => openSettingsSection(device, '비밀번호 변경'),
  },
] as const;

for (const startPage of pagesLeftByTheLastCase) {
  test(`a case starting signed in on ${startPage.name} signs it out`, async ({ page }) => {
    await registerSyntheticAccount(page.request, '다른 화면의 세션');
    await page.goto('/');
    const device = webDevice(page);
    await startPage.open(device);
    await expect(
      page.getByRole('button', { name: '소비 가져오기', exact: true }).filter({ visible: true }),
    ).toHaveCount(0);

    await ensureSignedOut(device, annotateRunningTest);

    await expect(authForm(page)).toBeVisible();
  });
}

type AuthMode = 'sign-up' | 'sign-in';
type Remount = { to: AuthMode; when: 'after-a-while' | 'as-a-switch-is-pressed' };

const remountAfterMs = 400;

// Longer than the helper's 3 s switch press, so a press that starts as the erasure screen appears times out.
const erasureScreenMs = 3500;

/**
 * A stand-in for the app's auth form that mounts in one mode and remounts, possibly in another or after an
 * erasure screen without the form, as a start that ends a dead session does (or stays when no remount is given); it counts presses of the mode switches and lands on a ledger on submit.
 */
async function showRemountingAuthForm(
  page: Page,
  { mountsIn, remount }: { mountsIn: AuthMode; remount?: Remount },
): Promise<void> {
  await page.setContent(`
    <div class="auth-form">
      <form>
        <label data-mode="sign-up">이름 <input name="name" /></label>
        <label>이메일 <input name="email" /></label>
        <label>비밀번호 <input name="password" type="password" /></label>
        <label data-mode="sign-up"><input type="checkbox" /> ${categoryAgreement}</label>
        <button data-mode="sign-up">내 가계부 만들기</button>
        <button data-mode="sign-in">로그인</button>
      </form>
      <div role="tablist">
        <button type="button" role="tab" data-switch-to="sign-in">로그인</button>
        <button type="button" role="tab" data-switch-to="sign-up">가입</button>
      </div>
    </div>
    <aside id="ledger" aria-label="가계부 메뉴" hidden><nav><button>나의 다이어리</button></nav></aside>
    <script>
      document.body.dataset.modeSwitches = '0';
      const show = mode =>
        document.querySelectorAll('[data-mode]').forEach(element => {
          element.hidden = element.dataset.mode !== mode;
        });
      show(${JSON.stringify(mountsIn)});
      const remount = ${JSON.stringify(remount ?? null)};
      if (remount?.when === 'after-a-while') setTimeout(() => show(remount.to), ${remountAfterMs});
      if (remount?.when === 'as-a-switch-is-pressed')
        document.querySelectorAll('[data-switch-to]').forEach(button =>
          button.addEventListener(
            'mouseover',
            () => {
              const form = document.querySelector('.auth-form');
              form.hidden = true;
              setTimeout(() => {
                show(remount.to);
                form.hidden = false;
              }, ${erasureScreenMs});
            },
            { once: true },
          ),
        );
      document.querySelectorAll('[data-switch-to]').forEach(button =>
        button.addEventListener('click', () => {
          document.body.dataset.modeSwitches = String(Number(document.body.dataset.modeSwitches) + 1);
          show(button.dataset.switchTo);
        }),
      );
      document.querySelector('form').addEventListener('submit', event => {
        event.preventDefault();
        document.querySelector('.auth-form').hidden = true;
        document.getElementById('ledger').hidden = false;
      });
    </script>`);
}

async function modeSwitchPresses(page: Page): Promise<number> {
  return Number(await page.locator('body').getAttribute('data-mode-switches'));
}

test('signing up waits out a sign-in form that remounts in sign-up mode instead of switching it', async ({
  page,
}) => {
  await showRemountingAuthForm(page, {
    mountsIn: 'sign-in',
    remount: { to: 'sign-up', when: 'after-a-while' },
  });

  await signUp(webDevice(page), syntheticAccount('다시 그려진 가입'));

  expect(await modeSwitchPresses(page)).toBe(0);
});

test('signing in waits out a sign-up form that remounts in sign-in mode instead of switching it', async ({
  page,
}) => {
  await showRemountingAuthForm(page, {
    mountsIn: 'sign-up',
    remount: { to: 'sign-in', when: 'after-a-while' },
  });

  await signIn(webDevice(page), syntheticAccount('다시 그려진 로그인'));

  expect(await modeSwitchPresses(page)).toBe(0);
});

test('signing up switches a form that settles in sign-in mode once', async ({ page }) => {
  await showRemountingAuthForm(page, { mountsIn: 'sign-in' });

  await signUp(webDevice(page), syntheticAccount('로그인에 머문 가입'));

  expect(await modeSwitchPresses(page)).toBe(1);
});

test('signing up presses the switch again when the erasure screen takes the form away mid-press', async ({
  page,
}) => {
  await showRemountingAuthForm(page, {
    mountsIn: 'sign-in',
    remount: { to: 'sign-in', when: 'as-a-switch-is-pressed' },
  });

  await signUp(webDevice(page), syntheticAccount('누르는 순간 사라진 가입 전환'));

  expect(await modeSwitchPresses(page)).toBe(1);
});
