import {expect} from '@playwright/test';
import {randomBytes} from 'node:crypto';
import {ensureSignedOut,expectSignInRefused,openSettings,signIn,signOut,signUp,syntheticAccount,waitForStart,type SyntheticAccount} from './helpers/account-screens';
import {deviceRunFilePath} from './helpers/device-settings';
import type {Device} from './helpers/devices';
import {expectDiaryTotal,recordManually,seoulToday} from './helpers/ledger-screens';
import {latestMail,type CapturedMail} from './helpers/mail-outbox';
import {test,type PhoneSession} from './helpers/phone-session';
import {expireSessions} from './helpers/test-ledger';

// Sign-up, sign-in, sessions across the phone and the web, password change, expiry, email verification and recovery.

const mailTimeoutMs=15000;

async function changePassword(device:Device,{from,to}:{from:string;to:string}):Promise<void>{
  await openSettings(device);
  const panel=device.page().locator('section').filter({has:device.page().getByRole('heading',{name:'비밀번호 변경',exact:true})});
  await panel.getByLabel('현재 비밀번호',{exact:true}).fill(from);
  await panel.getByLabel('새 비밀번호',{exact:true}).fill(to);
  await panel.getByLabel('새 비밀번호 확인',{exact:true}).fill(to);
  await device.press(panel.getByRole('button',{name:'비밀번호 변경하기',exact:true}));
  await expect(panel.getByRole('status')).toHaveText('비밀번호를 변경했어요. 다른 기기에서는 새 비밀번호로 로그인해 주세요.');
}

async function mailFor(phone:PhoneSession,query:Pick<CapturedMail,'kind'|'to'>):Promise<CapturedMail>{
  const outbox=deviceRunFilePath(phone.settings.databasePath,'mail');
  await expect.poll(()=>latestMail(outbox,query),{timeout:mailTimeoutMs}).toBeDefined();
  const mail=await latestMail(outbox,query);
  if(!mail)throw new Error(`no ${query.kind} mail was sent`);
  return mail;
}

function newPassword():string{
  return randomBytes(12).toString('base64url');
}

test('signs up on the phone, signs out and back in, and refuses a wrong password',async({onPhone,phone})=>{
  const account=syntheticAccount('계정 시험');
  await signUp(onPhone,account);
  await recordManually(onPhone,{merchant:'계정 시험 카페',issuer:'시험카드',amountWon:4800,category:'카페'});

  await signOut(onPhone);
  await expectSignInRefused(onPhone,{email:account.email,password:newPassword()});
  await signIn(onPhone,account);
  await expectDiaryTotal(onPhone,4800);

  await phone.relaunch();
  expect(await waitForStart(onPhone)).toBe('signed-in');
  await expectDiaryTotal(onPhone,4800);
});

test('the same account on the web sees the phone\'s spending, and signing out on the web keeps the phone signed in',async({onPhone,onWeb,phone})=>{
  const account=syntheticAccount('두 기기');
  await signUp(onPhone,account);
  await recordManually(onPhone,{merchant:'두 기기 분식',issuer:'시험카드',amountWon:9100,category:'식비'});

  await signIn(onWeb,account);
  await expectDiaryTotal(onWeb,9100);
  await recordManually(onWeb,{merchant:'두 기기 서점',issuer:'시험카드',amountWon:15000,category:'문화'});

  await signOut(onWeb);
  await phone.relaunch();
  expect(await waitForStart(onPhone)).toBe('signed-in');
  await expectDiaryTotal(onPhone,24100);
});

test('a password change on the phone ends the web session and only the new password signs in',async({onPhone,onWeb,phone})=>{
  const account=syntheticAccount('비밀번호 변경');
  await signUp(onPhone,account);
  await signIn(onWeb,account);

  const changed:SyntheticAccount={...account,password:newPassword()};
  await changePassword(onPhone,{from:account.password,to:changed.password});

  await onWeb.page().reload();
  expect(await waitForStart(onWeb)).toBe('signed-out');
  await expectSignInRefused(onWeb,account);
  await signIn(onWeb,changed);

  await phone.relaunch();
  expect(await waitForStart(onPhone)).toBe('signed-in');
});

test('an expired session sends the phone back to sign-in, and signing in again restores the ledger',async({onPhone,phone})=>{
  const account=syntheticAccount('세션 만료');
  await signUp(onPhone,account);
  await recordManually(onPhone,{merchant:'세션 만료 약국',issuer:'시험카드',amountWon:7700,category:'의료',date:seoulToday()});

  expireSessions(phone.settings.databasePath,account.email);
  await phone.relaunch();
  expect(await waitForStart(onPhone)).toBe('signed-out');

  await signIn(onPhone,account);
  await expectDiaryTotal(onPhone,7700);
});

test('verifies the email from a link opened on the web, then recovers a forgotten password the same way',async({onPhone,onWeb,phone})=>{
  const account=syntheticAccount('메일 인증');
  await signUp(onPhone,account);

  await openSettings(onPhone);
  const page=onPhone.page();
  const verification=page.locator('section').filter({has:page.getByRole('heading',{name:'이메일 인증',exact:true})});
  await verification.getByLabel('인증 요청용 현재 비밀번호',{exact:true}).fill(account.password);
  await onPhone.press(verification.getByRole('button',{name:'인증 메일 요청',exact:true}));
  await expect(verification.getByRole('status')).toHaveText('가입 이메일로 인증 메일을 보냈어요. 30분 안에 링크를 열고 인증을 완료해 주세요.');

  // The Android app registers no link handler, so a mail link opens the website: the web device plays that part.
  const verify=await mailFor(phone,{kind:'verify',to:account.email});
  const web=onWeb.page();
  await web.goto(`/#verify=${verify.token}`);
  await expect(web.getByText('이메일 인증을 계속하려면 해당 계정으로 로그인해 주세요.',{exact:true})).toBeVisible();
  await web.getByLabel('이메일',{exact:true}).fill(account.email);
  await web.getByLabel('비밀번호',{exact:true}).fill(account.password);
  await onWeb.press(web.getByRole('button',{name:'로그인',exact:true}));
  await onWeb.press(web.getByRole('button',{name:'이 이메일 인증하기',exact:true}));
  await expect(web.getByRole('status').filter({hasText:'이메일 인증을 완료했어요.'})).toBeVisible();

  await phone.relaunch();
  await openSettings(onPhone);
  await expect(onPhone.page().getByRole('status').filter({hasText:'이메일 인증 완료'})).toBeVisible();

  await ensureSignedOut(onPhone);
  await onPhone.press(onPhone.page().getByRole('button',{name:'비밀번호를 잊으셨나요?',exact:true}));
  await onPhone.page().getByLabel('가입 이메일',{exact:true}).fill(account.email);
  await onPhone.press(onPhone.page().getByRole('button',{name:'복구 안내 요청',exact:true}));
  await expect(onPhone.page().getByRole('status').filter({hasText:'인증된 계정이면 복구 안내를 보내드립니다.'})).toBeVisible();

  const recover=await mailFor(phone,{kind:'recover',to:account.email});
  const recovered:SyntheticAccount={...account,password:newPassword()};
  await web.goto(`/#recover=${recover.token}`);
  await web.getByLabel('새 비밀번호',{exact:true}).fill(recovered.password);
  await web.getByLabel('새 비밀번호 확인',{exact:true}).fill(recovered.password);
  await onWeb.press(web.getByRole('button',{name:'새 비밀번호 저장',exact:true}));
  await expect(web.getByRole('status')).toHaveText('비밀번호를 변경했어요. 새 비밀번호로 다시 로그인해 주세요.');

  await onPhone.press(onPhone.page().getByRole('button',{name:'로그인 화면으로 돌아가기',exact:true}));
  await expectSignInRefused(onPhone,account);
  await signIn(onPhone,recovered);
});
