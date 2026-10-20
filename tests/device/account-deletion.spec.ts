import {expect,type Locator} from '@playwright/test';
import {authForm,expectSignInRefused,openSettings,openTab,signIn,signUp,syntheticAccount,type SyntheticAccount} from './helpers/account-screens';
import type {Device} from './helpers/devices';
import {expectDiaryTotal,recordManually,transactionRow} from './helpers/ledger-screens';
import {test} from './helpers/phone-session';
import {createInvite,selectLedgerOnWeb,selectSharedLedgerOnWeb,submitInvite,webAccountSummary} from './helpers/sharing-screens';

// Account deletion: from another device (the phone erases its own copy) and on the phone with a shared ledger handed on.

// The phone checks for a deletion made elsewhere every 30 seconds while it is open.
const remoteErasureCheckMs=45000;

function deletionPanel(device:Device):Locator{
  return device.page().getByRole('region',{name:'계정 탈퇴',exact:true});
}

/** Open the deletion form in settings and return its impact summary. */
async function previewDeletion(device:Device):Promise<Locator>{
  await openSettings(device);
  const panel=deletionPanel(device);
  await device.press(panel.getByRole('button',{name:'탈퇴 전 삭제 내용 확인',exact:true}));
  return panel;
}

async function confirmDeletion(device:Device,account:SyntheticAccount):Promise<void>{
  const panel=deletionPanel(device);
  await panel.getByLabel('탈퇴 확인 비밀번호',{exact:true}).fill(account.password);
  await device.press(panel.getByRole('checkbox',{name:'내 거래 삭제와 공유 합계 변경을 확인했습니다.',exact:true}));
  await device.press(panel.getByRole('button',{name:'계정과 데이터 삭제',exact:true}));
}

/** Whether anything the app keeps in the WebView's storage still names this account. */
async function storageMentions(device:Device,userId:string):Promise<boolean>{
  return device.page().evaluate(id=>Object.keys(localStorage).some(key=>key.includes(id)||(localStorage.getItem(key)??'').includes(id)),userId);
}

test('a deletion made on the web reaches the open phone, which erases its own copy and signs out',async({onPhone,onWeb})=>{
  const account=syntheticAccount('웹에서 탈퇴');
  await signUp(onPhone,account);
  await recordManually(onPhone,{merchant:'탈퇴 전 빵집',issuer:'폰카드',amountWon:5200,category:'식비'});
  await signIn(onWeb,account);
  const {user}=await webAccountSummary(onWeb);
  expect(await storageMentions(onPhone,user.id)).toBe(true);

  const panel=await previewDeletion(onWeb);
  await expect(panel).toContainText('내 거래 1건(공유 0건), 개인 대시보드 0개를 삭제합니다.');
  await confirmDeletion(onWeb,account);
  await expect(authForm(onWeb.page())).toBeVisible();

  await expect(authForm(onPhone.page())).toBeVisible({timeout:remoteErasureCheckMs});
  expect(await storageMentions(onPhone,user.id)).toBe(false);
  await expectSignInRefused(onPhone,account);
});

test('deleting the account on the phone hands its shared ledger to the web partner and removes only its own records',async({onPhone,onWeb})=>{
  const owner=syntheticAccount('폰에서 탈퇴');
  const partner=syntheticAccount('남는 짝꿍');
  await signUp(onPhone,owner);
  await recordManually(onPhone,{merchant:'떠나는 주인 마트',issuer:'주인카드',amountWon:10000,category:'장보기'});
  const token=await createInvite(onPhone);

  await signUp(onWeb,partner);
  await submitInvite(onWeb,token);
  await expect(onWeb.page().getByRole('status').filter({hasText:'참여했어요.'})).toBeVisible();
  const sharedId=await selectSharedLedgerOnWeb(onWeb);
  await recordManually(onWeb,{merchant:'남는 짝꿍 약국',issuer:'짝꿍카드',amountWon:3000,category:'의료'});
  await expectDiaryTotal(onWeb,13000);

  const panel=await previewDeletion(onPhone);
  await expect(panel).toContainText('내 거래 1건(공유 1건), 개인 대시보드 0개를 삭제합니다.');
  await panel.getByRole('combobox').selectOption({label:partner.name});
  await confirmDeletion(onPhone,owner);
  await expect(authForm(onPhone.page())).toBeVisible();
  await expectSignInRefused(onPhone,owner);

  await onWeb.page().reload();
  const summary=await webAccountSummary(onWeb);
  expect(summary.groups.find(group=>group.id===sharedId)?.ownerId).toBe(summary.user.id);
  await selectLedgerOnWeb(onWeb,sharedId);
  await expectDiaryTotal(onWeb,3000);
  await openTab(onWeb,'소비 내역');
  await expect(transactionRow(onWeb.page(),'떠나는 주인 마트')).toHaveCount(0);
  await openTab(onWeb,'함께 쓰기');
  await expect(onWeb.page().locator('.member-row')).toHaveCount(1);
});
