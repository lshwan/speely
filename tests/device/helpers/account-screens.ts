import { errors, expect, request, test, type Locator, type Page } from '@playwright/test';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Device } from './devices';
import { categoryAgreement } from '../../../domain/jev-category';

export type SyntheticAccount = { name: string; email: string; password: string };

// A rate-limited answer, as the client words it (domain/retry-after.ts) or the server's plain fallback.
// The device suite honours it instead of disabling limits.
const rateLimitedAnswer =
  /^(?:요청이 잠시 많아졌어요\. (?:(\d+)초|(\d+)분) 후 다시 시도해 주세요\.|잠시 후 다시 시도하세요\.)$/;
const rateLimitWindowMs = 61000;
const retryMarginMs = 1000;
const startTimeoutMs = 30000;
const startScreenReadIntervalMs = 100;
// A spec's start state may follow a failed first session check; one that keeps failing still fails the test.
const connectionErrorRestartLimit = 2;

export function syntheticAccount(name: string): SyntheticAccount {
  return {
    name,
    email: `device-${randomUUID()}@example.com`,
    password: randomBytes(12).toString('base64url'),
  };
}

/** The signed-in shell's menu: shown on every page once a signed-in ledger has loaded. */
function ledgerReady(page: Page): Locator {
  return page.getByRole('complementary', { name: '가계부 메뉴', exact: true });
}

export function authForm(page: Page): Locator {
  return page.locator('.auth-form form');
}

/** The startup screen shown when the session check fails for any reason but a 401. */
function connectionError(page: Page): Locator {
  return page.getByRole('button', { name: '연결 다시 시도', exact: true });
}

/** The account erasure screen a start passes through after the server ends a deleted account's session. */
function accountErasure(page: Page): Locator {
  return page.getByRole('heading', { name: '계정을 삭제했습니다', exact: true });
}

type StartScreen = 'signed-in' | 'signed-out' | 'connection-error';

type ShownScreen = StartScreen | 'account-erasure' | 'unrecognised';

/** A step a helper took that a reader of the run must see, shaped as a Playwright annotation. */
export type HelperStep = { type: string; description: string };

type RecordStep = (step: HelperStep) => void;

/** Inside a test: the step becomes the test's annotation. */
export function annotateRunningTest(step: HelperStep): void {
  test.info().annotations.push(step);
}

/** Outside any test (a worker fixture, global teardown), where test.info() throws: the step goes to the run's output. */
export function printOutsideTest({ type, description }: HelperStep): void {
  console.warn(`${type}: ${description}`);
}

/** What the app shows at one read: a start screen, or a screen it passes through on the way to one. */
async function readShownScreen(page: Page): Promise<ShownScreen> {
  if (await ledgerReady(page).isVisible()) return 'signed-in';
  if (await authForm(page).isVisible()) return 'signed-out';
  if (await connectionError(page).isVisible()) return 'connection-error';
  if (await accountErasure(page).isVisible()) return 'account-erasure';
  return 'unrecognised';
}

function isStartScreen(shown: ShownScreen): shown is StartScreen {
  return shown === 'signed-in' || shown === 'signed-out' || shown === 'connection-error';
}

const shownScreenDescriptions: Readonly<Record<ShownScreen, string>> = Object.freeze({
  'signed-in': 'the ledger',
  'signed-out': 'the sign-in form',
  'connection-error': 'the connection-error screen',
  'account-erasure': 'the account erasure screen ("계정을 삭제했습니다")',
  unrecognised: 'none of the ledger, the sign-in form, the connection-error or erasure screen',
});

/** Read the screen until one start screen is itself visible, waiting through erasure, remount and loading. */
async function waitForStartScreen(device: Device): Promise<StartScreen> {
  const deadline = Date.now() + startTimeoutMs;
  for (;;) {
    const shown = await readShownScreen(device.page());
    if (isStartScreen(shown)) return shown;
    if (Date.now() >= deadline)
      throw new Error(
        `The ${device.name} app reached no start screen in ${startTimeoutMs} ms; ` +
          `it last showed ${shownScreenDescriptions[shown]}`,
      );
    await device.page().waitForTimeout(startScreenReadIntervalMs);
  }
}

const sessionCheckFailure =
  'failed its session check (server unreachable or erroring): ' +
  'it shows "서버에 연결하지 못해 로그인 상태를 확인할 수 없어요."';

/** Wait until the app shows a loaded ledger or the sign-in form, and say which; a failed session check fails the test. */
export async function waitForStart(device: Device): Promise<'signed-in' | 'signed-out'> {
  const screen = await waitForStartScreen(device);
  if (screen === 'connection-error')
    throw new Error(`The ${device.name} app ${sessionCheckFailure}`);
  return screen;
}

/** Like waitForStart, for the state a spec starts in: restart the app past a failed session check, recording each restart. */
async function recoverStart(
  device: Device,
  recordRestart: RecordStep,
): Promise<'signed-in' | 'signed-out'> {
  for (let restarts = 0; ; restarts++) {
    const screen = await waitForStartScreen(device);
    if (screen !== 'connection-error') return screen;
    if (restarts === connectionErrorRestartLimit)
      throw new Error(`The ${device.name} app, after ${restarts} restarts, ${sessionCheckFailure}`);
    recordRestart({
      type: 'connection-error-restart',
      description: `${device.name} restart ${restarts + 1}`,
    });
    await device.restart();
  }
}

export async function openSettings(device: Device): Promise<void> {
  const page = device.page();
  // Right after a restart neither button is rendered yet, so wait for whichever layout shows one.
  const settings = page
    .getByRole('button', { name: '설정 열기', exact: true })
    .or(page.getByRole('button', { name: '설정', exact: true }))
    .filter({ visible: true });
  await device.press(settings);
  await expect(page.getByRole('button', { name: '계정 탈퇴', exact: true })).toBeVisible();
}

/** The settings index rows, each named as the sub-screen it opens. */
export type SettingsSectionName =
  | '비밀번호 변경'
  | '이메일 인증'
  | '문자·앱 알림 가져오기'
  | '함께 쓰는 카테고리'
  | '나의 분류 규칙'
  | '소비 패턴 개선 참여'
  | '계정 탈퇴';

/** Open settings, then the sub-screen behind one of its rows. */
export async function openSettingsSection(
  device: Device,
  name: SettingsSectionName,
): Promise<void> {
  await openSettings(device);
  const page = device.page();
  await device.press(page.getByRole('button', { name, exact: true }));
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

// The review tab's name carries its pending count when there is one ("분류 확인 3").
const tabNames = Object.freeze({
  '나의 다이어리': /^나의 다이어리$/,
  '소비 내역': /^소비 내역$/,
  '분류 확인': /^분류 확인\s*\d*$/,
  '함께 쓰기': /^함께 쓰기$/,
  '소비 이야기': /^소비 이야기$/,
});

export async function openTab(device: Device, tab: keyof typeof tabNames): Promise<void> {
  await device.press(device.page().getByRole('button', { name: tabNames[tab] }).first());
}

export async function signOut(device: Device): Promise<void> {
  const closeImport = device.page().getByRole('button', { name: '가져오기 닫기', exact: true });
  if (await closeImport.isVisible()) await device.press(closeImport);
  await openSettings(device);
  await device.press(
    device.page().getByRole('button', { name: '이 계정에서 로그아웃', exact: true }),
  );
  await expect(authForm(device.page())).toBeVisible();
}

/**
 * Leave the device on the sign-in form from whatever screen it shows. A signed-in screen is started again
 * before signing out: the last case may have deleted the account it holds, and only a fresh start's
 * session check tells a live session from one that will end mid-way through signing out. Each restart past
 * a failed session check is recorded through recordRestart.
 */
export async function ensureSignedOut(device: Device, recordRestart: RecordStep): Promise<void> {
  if ((await recoverStart(device, recordRestart)) === 'signed-out') return;
  await device.restart();
  if ((await recoverStart(device, recordRestart)) === 'signed-in') await signOut(device);
}

function rateLimitWaitMs([, seconds, minutes]: RegExpExecArray): number {
  if (seconds) return Number(seconds) * 1000 + retryMarginMs;
  if (minutes) return Number(minutes) * 60000 + retryMarginMs;
  return rateLimitWindowMs;
}

/** The screen a submit leads to, or the form's refusal, whichever shows first; null when it landed. */
async function waitForAnswer(page: Page, landing: Locator): Promise<string | null> {
  const refusal = authForm(page).getByRole('alert');
  await expect(landing.or(refusal)).toBeVisible({ timeout: startTimeoutMs });
  return (await refusal.isVisible()) ? refusal.innerText() : null;
}

/** Press the form's submit button, waiting out the server's per-minute limit once if it answers with it. */
async function submitAuthForm(device: Device, submit: Locator, landing: Locator): Promise<void> {
  const page = device.page();
  await device.press(submit);
  const refusal = await waitForAnswer(page, landing);
  const rateLimited = refusal === null ? null : rateLimitedAnswer.exec(refusal);
  if (!rateLimited) return;

  await page.waitForTimeout(rateLimitWaitMs(rateLimited));
  await device.press(submit);
  const retryRefusal = await waitForAnswer(page, landing);
  if (retryRefusal !== null && rateLimitedAnswer.test(retryRefusal))
    throw new Error(
      `The ${device.name} auth form was still rate-limited after waiting it out once: "${retryRefusal}"`,
    );
}

type AuthMode = 'sign-up' | 'sign-in';

const authModeReadIntervalMs = 250;
// A start that ends a dead session can mount the form twice (the refusal's, then the erasure's),
// so one read is not its mode.
const authModeSteadyReads = 6;
const authModeReadLimit = startTimeoutMs / authModeReadIntervalMs;
const authModeSwitchTimeoutMs = 3000;
const authModeSwitchAttempts = 3;

function authSubmit(page: Page, mode: AuthMode): Locator {
  switch (mode) {
    case 'sign-up':
      return page.getByRole('button', { name: '내 가계부 만들기', exact: true });
    case 'sign-in':
      return authForm(page).getByRole('button', { name: '로그인', exact: true });
    default: {
      const unhandled: never = mode;
      throw new Error(`Unknown auth mode ${String(unhandled)}`);
    }
  }
}

/** The 로그인/가입 tab that switches the form into this mode; both tabs show in either mode. */
function authModeSwitch(page: Page, mode: AuthMode): Locator {
  switch (mode) {
    case 'sign-up':
      return page.getByRole('tab', { name: '가입', exact: true });
    case 'sign-in':
      return page.getByRole('tab', { name: '로그인', exact: true });
    default: {
      const unhandled: never = mode;
      throw new Error(`Unknown auth mode ${String(unhandled)}`);
    }
  }
}

async function readAuthMode(page: Page): Promise<AuthMode | 'unsettled'> {
  if (await authSubmit(page, 'sign-up').isVisible()) return 'sign-up';
  if (await authSubmit(page, 'sign-in').isVisible()) return 'sign-in';
  return 'unsettled';
}

/** The mode the auth form keeps over a run of steady reads. */
async function settledAuthMode(device: Device): Promise<AuthMode> {
  const page = device.page();
  let steady = { mode: await readAuthMode(page), reads: 1 };
  for (let reads = 1; reads < authModeReadLimit; reads++) {
    if (steady.mode !== 'unsettled' && steady.reads >= authModeSteadyReads) return steady.mode;
    await page.waitForTimeout(authModeReadIntervalMs);
    const mode = await readAuthMode(page);
    steady = { mode, reads: mode === steady.mode ? steady.reads + 1 : 1 };
  }
  throw new Error(
    `The ${device.name} auth form did not keep one mode for ${authModeSteadyReads} reads in ${startTimeoutMs} ms`,
  );
}

/** Bring the signed-out form into this mode, switching only from a settled other mode; returns its submit button. */
async function showAuthMode(device: Device, mode: AuthMode): Promise<Locator> {
  const page = device.page();
  for (let attempts = 0; ; attempts++) {
    if ((await settledAuthMode(device)) === mode) return authSubmit(page, mode);
    if (attempts === authModeSwitchAttempts)
      throw new Error(
        `The ${device.name} auth form stayed out of ${mode} mode after ${attempts} switches`,
      );
    await pressAuthModeSwitch(device, mode);
  }
}

async function pressAuthModeSwitch(device: Device, mode: AuthMode): Promise<void> {
  try {
    await device.press(authModeSwitch(device.page(), mode), {
      timeoutMs: authModeSwitchTimeoutMs,
    });
  } catch (error) {
    // A remount through the erasure screen, which has no tabs, can take the switch away mid-press;
    // the next settle reads the mode it left.
    if (!(error instanceof errors.TimeoutError)) throw error;
  }
}

export async function signUp(device: Device, account: SyntheticAccount): Promise<void> {
  await ensureSignedOut(device, annotateRunningTest);
  const page = device.page();
  const create = await showAuthMode(device, 'sign-up');

  await page.getByLabel('이름', { exact: true }).fill(account.name);
  await page.getByLabel('이메일', { exact: true }).fill(account.email);
  await page.getByLabel('비밀번호', { exact: true }).fill(account.password);
  await device.press(page.getByRole('checkbox', { name: categoryAgreement, exact: true }));
  await submitAuthForm(device, create, ledgerReady(page));
  await expect(ledgerReady(page)).toBeVisible({ timeout: startTimeoutMs });
}

/** Fill and send the sign-in form from the signed-out screen; the caller checks the outcome. */
async function submitSignIn(
  device: Device,
  { email, password }: Pick<SyntheticAccount, 'email' | 'password'>,
  landing: Locator,
): Promise<void> {
  const page = device.page();
  const submit = await showAuthMode(device, 'sign-in');

  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await submitAuthForm(device, submit, landing);
}

export async function signIn(
  device: Device,
  account: Pick<SyntheticAccount, 'email' | 'password'>,
): Promise<void> {
  await ensureSignedOut(device, annotateRunningTest);
  const landing = ledgerReady(device.page());
  await submitSignIn(device, account, landing);
  await expect(landing).toBeVisible({ timeout: startTimeoutMs });
}

/** Sign in from a mailed verification link's sign-in screen; returns the button that confirms the email. */
export async function signInToVerifyEmail(
  device: Device,
  account: Pick<SyntheticAccount, 'email' | 'password'>,
): Promise<Locator> {
  const page = device.page();
  await expect(
    page.getByText('이메일 인증을 계속하려면 해당 계정으로 로그인해 주세요.', { exact: true }),
  ).toBeVisible();
  const confirm = page.getByRole('button', { name: '이 이메일 인증하기', exact: true });
  await submitSignIn(device, account, confirm);
  await expect(confirm).toBeVisible({ timeout: startTimeoutMs });
  return confirm;
}

/** `never-agreed` stands for an account made before sign-up asked for the categorization agreement. */
export type CategoryAgreement = 'agreed-at-sign-up' | 'never-agreed';

/**
 * Registers without the categorization agreement, which the sign-up form would require, through its own
 * request context so no device's session changes; the caller signs the devices in.
 */
export async function registerNeverAgreed(
  server: { baseUrl: string; appOrigin: string },
  account: SyntheticAccount,
): Promise<void> {
  const api = await request.newContext({ baseURL: server.baseUrl });
  try {
    const register = () =>
      api.post('/api/auth/register', { headers: { origin: server.appOrigin }, data: account });
    const first = await register();
    if (first.status() !== 429) {
      expect(first.status()).toBe(200);
      return;
    }
    await new Promise(resolve => setTimeout(resolve, rateLimitWindowMs));
    expect((await register()).status()).toBe(200);
  } finally {
    await api.dispose();
  }
}

/** One account, signed up on the device that starts the flow and signed in on the other. */
export async function sharedAccount(
  { actor, observer }: { actor: Device; observer: Device },
  name: string,
  categoryAgreement: CategoryAgreement = 'agreed-at-sign-up',
): Promise<SyntheticAccount> {
  const account = syntheticAccount(name);
  switch (categoryAgreement) {
    case 'agreed-at-sign-up':
      await signUp(actor, account);
      break;
    case 'never-agreed': {
      const { origin } = new URL((actor.name === 'web' ? actor : observer).page().url());
      await registerNeverAgreed({ baseUrl: origin, appOrigin: origin }, account);
      await signIn(actor, account);
      break;
    }
    default: {
      const unhandled: never = categoryAgreement;
      throw new Error(`Unknown category agreement ${String(unhandled)}`);
    }
  }
  await signIn(observer, account);
  return account;
}

/** The sign-in form's refusal for these credentials. */
export async function expectSignInRefused(
  device: Device,
  account: Pick<SyntheticAccount, 'email' | 'password'>,
): Promise<void> {
  await ensureSignedOut(device, annotateRunningTest);
  await submitSignIn(device, account, ledgerReady(device.page()));
  await expect(authForm(device.page()).getByRole('alert')).toHaveText(
    '이메일 또는 비밀번호를 확인하세요.',
  );
}
