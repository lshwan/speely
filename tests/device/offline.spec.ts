import {expect} from '@playwright/test';
import {redirectApi} from '../../scripts/device/android/physical-device';
import {openTab,signIn,signUp,syntheticAccount} from './helpers/account-screens';
import {deviceServerPort,offlineRelayPort} from './helpers/device-settings';
import {dismissNotice,expectDiaryTotal,expectTransactionCount,fillManualRecord,openImport,recordManually} from './helpers/ledger-screens';
import {startOfflineRelay,type OfflineRelay} from './helpers/offline-relay';
import {test as deviceTest} from './helpers/phone-session';

// The phone loses the server while the web device stays connected. Re-pointing adb reverse alone is not enough:
// the app's keep-alive connections outlive it, so the phone reaches the server through a relay the test cuts.

const test=deviceTest.extend<{relay:OfflineRelay}>({
  relay:async({phone},provideRelay)=>{
    const relay=await startOfflineRelay({port:offlineRelayPort,serverPort:deviceServerPort});
    try{
      const redirect=await redirectApi(phone.adb.run,{devicePort:phone.settings.appApiPort,serverPort:offlineRelayPort});
      try{
        await phone.relaunch();
        await provideRelay(relay);
      }finally{
        await redirect.restore();
        await phone.relaunch();
      }
    }finally{
      await relay.close();
    }
  },
});

/** Run the work with the phone cut off from the server, then let it reach the server again. */
async function whileOffline(relay:OfflineRelay,work:()=>Promise<void>):Promise<void>{
  relay.disconnect();
  try{
    await work();
  }finally{
    relay.reconnect();
  }
}

test('keeps a record saved offline and sends it once on reconnect, alongside what the web recorded meanwhile',async({onPhone,onWeb,phone,relay})=>{
  const account=syntheticAccount('오프라인 기록');
  await signUp(onPhone,account);
  await signIn(onWeb,account);

  await whileOffline(relay,async()=>{
    const dialog=await openImport(onPhone);
    await fillManualRecord(onPhone,{merchant:'오프라인 분식',issuer:'폰카드',amountWon:7300,category:'식비'});
    await onPhone.press(dialog.getByRole('button',{name:'기록 저장',exact:true}));
    await expect(dialog.getByRole('region',{name:'보관된 등록 요청'})).toContainText('오프라인 분식 · 7,300원');
    await recordManually(onWeb,{merchant:'그동안 웹 서점',issuer:'웹카드',amountWon:12000,category:'문화'});
  });

  await phone.relaunch();
  const dialog=await openImport(onPhone);
  await onPhone.press(dialog.getByRole('button',{name:'보관한 요청 다시 보내기',exact:true}));
  await expect(dialog).toBeHidden({timeout:30000});
  await expectDiaryTotal(onPhone,19300);
  await expectTransactionCount(onPhone,2);

  // The resend used the stored request id, so another relaunch finds nothing left to send.
  await phone.relaunch();
  const reopened=await openImport(onPhone);
  await expect(reopened.getByRole('region',{name:'보관된 등록 요청'})).toHaveCount(0);
  await onPhone.press(reopened.getByRole('button',{name:'가져오기 닫기',exact:true}));
  await onWeb.page().reload();
  await expectDiaryTotal(onWeb,19300);
  await expectTransactionCount(onWeb,2);
});

test('starts without the server, says it cannot check the sign-in, and opens the ledger once the connection is back',async({onPhone,phone,relay})=>{
  await signUp(onPhone,syntheticAccount('오프라인 시작'));
  await recordManually(onPhone,{merchant:'연결 확인 편의점',issuer:'폰카드',amountWon:2500,category:'쇼핑'});

  await whileOffline(relay,async()=>{
    await phone.relaunch();
    await expect(onPhone.page().getByRole('alert')).toHaveText('서버에 연결하지 못해 로그인 상태를 확인할 수 없어요.');
    await expect(onPhone.page().locator('body')).not.toContainText('연결 확인 편의점');
  });

  await onPhone.press(onPhone.page().getByRole('button',{name:'연결 다시 시도',exact:true}));
  await expectDiaryTotal(onPhone,2500);
});

test('keeps a diary design saved offline on the phone and confirms it with the server on reconnect',async({onPhone,onWeb,phone,relay})=>{
  const account=syntheticAccount('오프라인 디자인');
  await signUp(onPhone,account);
  const page=onPhone.page();
  await openTab(onPhone,'나의 다이어리');
  await dismissNotice(onPhone);
  await onPhone.press(page.getByRole('button',{name:'다이어리 꾸미기',exact:true}));
  await page.getByRole('combobox',{name:'테마',exact:true}).selectOption('sage');

  const recovery=()=>onPhone.page().getByRole('region',{name:'디자인 저장 요청 복구'});
  await whileOffline(relay,async()=>{
    await onPhone.press(page.getByRole('button',{name:/^(변경 저장|저장하기)$/}));
    await expect(recovery()).toContainText('저장할 디자인: 우리의 소비 다이어리');
  });

  await phone.relaunch();
  await openTab(onPhone,'나의 다이어리');
  await onPhone.press(recovery().getByRole('button',{name:'저장 요청 이어서 확인',exact:true}));
  await onPhone.press(recovery().getByRole('button',{name:'보관한 저장 요청 확인',exact:true}));
  await expect(onPhone.page().getByRole('status').filter({hasText:'다이어리를 저장했어요.'})).toBeVisible();
  await expect(recovery()).toHaveCount(0);

  await signIn(onWeb,account);
  await expect(onWeb.page().locator('.app')).toHaveClass(/theme-sage/);
});
