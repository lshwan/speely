import {dismissAndroidKeyboard} from './android-keyboard';
import {androidCurrentPage} from './android-current-page';
import {tapAndroidSettingsNode} from './android-settings-ui';
import {androidTestDevice} from './android-test-device';
import {_android,expect} from '@playwright/test';
import {writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {seoulDate} from '../../../domain/ledger';

const adb='/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const run=(...args:string[])=>execFileSync(adb,['-s','emulator-5556',...args],{encoding:'utf8'});

const environment=await androidTestDevice(async(...args)=>({stdout:run(...args)}));

const device=(await _android.devices()).find(d=>d.serial()==='emulator-5556');

if(!device)throw new Error('Isolated emulator unavailable');

const currentPage=()=>androidCurrentPage(device,async()=>({stdout:run('shell','pidof','app.speely.diary')}));

let page=await currentPage();

page.setDefaultTimeout(20000);

const results:{flow:string;passed:boolean;error?:string;elapsedMs?:number}[]=[];

const marker='AUTOCAPTURECAFE';

const permissionUi=process.env.SPEELY_ANDROID_SMS_PERMISSION==='ui';

const notification=process.env.SPEELY_ANDROID_CAPTURE_SOURCE==='notification';

const fixture=process.env.SPEELY_ANDROID_NOTIFICATION_PROVIDER==='fixture';

try{
  await expect(page.getByLabel('이름',{exact:true}).or(page.getByRole('button',{name:/^(설정|설정 열기)$/}))).toBeVisible({timeout:30000});

  if(await page.getByRole('button',{name:/^(설정|설정 열기)$/}).isVisible()){
    await page.getByRole('button',{name:/^(설정|설정 열기)$/}).click();
    await page.getByRole('button',{name:'이 계정에서 로그아웃',exact:true}).last().click();
  }

  await page.getByLabel('이름',{exact:true}).fill('자동읽기테스터');
  await page.getByLabel('이메일',{exact:true}).fill(`auto-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호',{exact:true}).fill('auto-password-123!');
  await dismissAndroidKeyboard(run);
  await page.getByRole('button',{name:'내 가계부 만들기'}).click();
  await expect(page.getByRole('heading',{name:'우리의 소비 다이어리'})).toBeVisible();
  if(!permissionUi&&!notification)run('shell','pm','grant','app.speely.diary','android.permission.RECEIVE_SMS');
  run('logcat','-c');
  await page.getByRole('button',{name:/^(설정|설정 열기)$/}).click();

  if(process.env.SPEELY_ANDROID_PREPARE_MODEL==='1'){
    const setup=page.getByRole('region',{name:'기기 모델 준비',exact:true});
    await expect(setup.getByText('기기 모델을 준비해 주세요.',{exact:true})).toBeVisible();
    await setup.getByRole('button',{name:'기기 모델 다운로드',exact:true}).click();
    await expect(setup.getByRole('progressbar',{name:'기기 모델 다운로드',exact:true})).toBeVisible();
    await expect(setup.getByRole('status')).toHaveText('기기 모델 준비 완료',{timeout:240000});

    results.push({
      flow:'fresh model downloads through authenticated UI, progress and verified ready state before capture',
      passed:true
    });
  }

  await page.getByRole('checkbox',{name:'새 결제 알림 모으기',exact:true}).check();
  await expect(page.getByRole('checkbox',{name:'앱을 닫아도 자동으로 읽기',exact:true})).not.toBeChecked();
  await page.getByRole('checkbox',{name:'앱을 닫아도 자동으로 읽기',exact:true}).check();
  await expect(page.getByRole('checkbox',{name:'앱을 보고 있을 때 자동으로 읽기',exact:true})).toBeChecked();
  await page.getByRole('textbox',{name:'카드 문자 발신 번호 (쉼표로 구분)',exact:true}).fill(notification?'':'15881234');
  if(notification)await page.getByRole('checkbox',{name:fixture?'Speely 알림 시험':'Messages',exact:true}).check();
  await dismissAndroidKeyboard(run);
  await page.getByRole('button',{name:'수집 설정 저장',exact:true}).click();

  if(notification){
    await tapAndroidSettingsNode(run,{resourceId:'android:id/title',text:'Speely'});
    results.push({flow:'actual OS notification settings opens Speely access page',passed:true});
    await tapAndroidSettingsNode(run,{resourceId:environment.sdk===34?'android:id/switch_widget':'com.android.settings:id/switchWidget'});
    await tapAndroidSettingsNode(run,{resourceId:'com.android.settings:id/allow_button',text:'Allow'});
    let backs=0;

    await expect.poll(()=>{
      const top=run('shell','dumpsys','activity','activities').split('\n').find(line=>line.includes('topResumedActivity='))??'';
      if(top.includes('app.speely.diary/.MainActivity'))return true;
      if(top.includes('com.android.settings/')&&backs++<4)run('shell','input','keyevent','4');
      return false;
    },{
      timeout:10000,
      intervals:[1000],
      message:'Return from actual notification Settings before interacting with WebView'
    }).toBe(true);

    await page.getByRole('button',{name:'알림 접근 상태 확인',exact:true}).click();
    await expect(page.getByText('앱 알림 접근: 허용됨',{exact:true})).toBeVisible();

    await expect.poll(async()=>{
      await page.getByRole('button',{name:'알림 접근 상태 확인',exact:true}).click();
      return page.getByText('알림 전달 연결: 연결됨',{exact:true}).count();
    },{timeout:30000}).toBe(1);

    expect(run('shell','dumpsys','package','app.speely.diary')).toMatch(/android\.permission\.RECEIVE_SMS: granted=false/);

    results.push({
      flow:'actual Settings UI grants notification access and listener connects while SMS permission remains denied',
      passed:true
    });
  }

  if(permissionUi){
    await device.tap({res:'com.android.permissioncontroller:id/permission_deny_button'},{timeout:30000});
    await expect(page.getByText('문자 권한: 허용 필요',{exact:true})).toBeVisible();
    await expect(page.getByText('문자 권한이 없어 새 문자를 가져올 수 없어요.',{exact:false})).toBeVisible();
    await expect(page.getByRole('button',{name:'수집 설정 저장',exact:true})).toBeEnabled();
    expect(run('shell','dumpsys','package','app.speely.diary')).toMatch(/android\.permission\.RECEIVE_SMS: granted=false/);

    results.push({
      flow:'actual OS SMS permission denial returns to usable settings and explains missing access',
      passed:true
    });

    await page.getByRole('button',{name:'수집 설정 저장',exact:true}).click();
    await device.tap({res:'com.android.permissioncontroller:id/permission_allow_button'},{timeout:30000});
    await expect(page.getByText('문자 권한: 허용됨',{exact:true})).toBeVisible();
    expect(run('shell','dumpsys','package','app.speely.diary')).toMatch(/android\.permission\.RECEIVE_SMS: granted=true/);

    results.push({
      flow:'second save opens actual OS SMS prompt and user grant updates app and system permission',
      passed:true
    });
  }

  await expect(page.getByRole('button',{name:'수집 설정 저장',exact:true})).toBeEnabled();
  await page.reload();
  await page.getByRole('button',{name:/^(설정|설정 열기)$/}).click();
  await expect(page.getByRole('checkbox',{name:'앱을 닫아도 자동으로 읽기',exact:true})).toBeChecked();

  results.push({
    flow:'background opt-in is off by default, enables automatic reading and persists through reload',
    passed:true
  });

  run('shell','input','keyevent','3');

  await expect.poll(()=>page.evaluate(async()=>{
    const app=(window as unknown as {Capacitor:{Plugins:{App:{getState:()=>Promise<{isActive:boolean}>}}}}).Capacitor.Plugins.App;
    return (await app.getState()).isActive;
  })).toBe(false);

  const previousPid=run('shell','pidof','app.speely.diary').trim();
  if(!/^\d+$/.test(previousPid))throw new Error('Expected one dedicated app process');
  run('shell','run-as','app.speely.diary','kill','-9',previousPid);

  await expect.poll(()=>{
    try{
      return run('shell','pidof','app.speely.diary').trim();
    }catch{
      return '';
    }
  }).not.toBe(previousPid);

  run('logcat','-c');
  await dismissAndroidKeyboard(run);

  if(fixture)
    run('shell','am','broadcast','--include-stopped-packages','-n','app.speely.diary.test/app.speely.diary.NotificationFixtureReceiver','--es','fixture','synthetic');
  else run('emu','sms','send','15881234',`삼성카드 승인 9,000원 KRW ${marker} ${seoulDate(new Date())} 12:30 일시불`);

  if(process.env.SPEELY_ANDROID_NOTIFICATION_EXPECT_HIDDEN==='1'){
    await expect.poll(()=>{
      try{
        return run('shell','pidof','app.speely.diary').trim();
      }catch{
        return '';
      }
    },{timeout:30000}).toMatch(/^\d+$/);

    run('shell','am','start','-W','-n','app.speely.diary/.MainActivity');

    page=await currentPage();
    page.setDefaultTimeout(20000);

    await page.getByRole('button',{name:/^(설정|설정 열기)$/}).click();

    await expect.poll(async()=>{
      await page.getByRole('button',{name:'알림 접근 상태 확인',exact:true}).click();
      return page.getByText('Android가 선택한 앱의 일부 알림 내용을 숨겨 내역을 읽지 못했어요.',{exact:false}).count();
    },{timeout:30000}).toBe(1);

    await page.getByRole('button',{name:'새로고침',exact:true}).click();
    await expect(page.getByText('새 결제 알림이 도착하면 여기에 모여요.',{exact:true})).toBeVisible();

    results.push({
      flow:'actual OS-redacted Messages notification shows unavailable-content guidance and no invented transaction draft',
      passed:true
    });

    await page.getByRole('button',{name:'이 계정에서 로그아웃',exact:true}).click();
    await expect(page.getByLabel('이름',{exact:true})).toBeVisible();
  }else{
    await expect.poll(()=>run('logcat','-d','-s','WM-WorkerWrapper').split('\n').filter(line=>line.includes('app.speely.diary.CaptureReadWorker')).join('\n'),{timeout:180000,intervals:[1000]}).toContain('Worker result SUCCESS');
    const sealedBeforeOpening=run('shell','run-as','app.speely.diary','cat','shared_prefs/speely_private_capture.xml');
    expect(sealedBeforeOpening).not.toContain(marker);
    run('shell','am','start','-n','app.speely.diary/.MainActivity');

    page=await currentPage();
    page.setDefaultTimeout(20000);

    await page.getByRole('button',{name:/^(설정|설정 열기)$/}).click();
    await expect(page.getByRole('button',{name:'읽은 결과 확인',exact:true})).toBeVisible({timeout:30000});
    // No write between the pre-open snapshot and the ready UI: completion predates
    // Activity creation, even if unrelated WorkManager jobs also logged SUCCESS.
    expect(run('shell','run-as','app.speely.diary','cat','shared_prefs/speely_private_capture.xml')).toBe(sealedBeforeOpening);

    results.push({
      flow:fixture?'killed background process captures actual public test-APK notification, Worker result exists before Activity reopens':notification?'killed background process captures Messages notification from synthetic OS SMS, Worker result exists before Activity reopens':'killed background process receives OS SMS, actual Worker result exists before Activity reopens',
      passed:true
    });

    await page.reload();
    await page.getByRole('button',{name:/^(설정|설정 열기)$/}).click();
    const reviewStarted=Date.now();
    await page.getByRole('button',{name:'읽은 결과 확인',exact:true}).click();
    await expect(page.getByRole('heading',{name:'가져오기 전에 확인하세요',exact:true})).toBeVisible({timeout:30000});
    await expect(page.getByRole('textbox',{name:'가맹점',exact:true})).toHaveValue(marker,{timeout:30000});

    results.push({
      flow:'persisted review becomes ready after native page reload',
      passed:true,
      elapsedMs:Date.now()-reviewStarted
    });

    await expect(page.getByRole('spinbutton',{name:'금액',exact:true})).toHaveValue('9000');
    await page.getByRole('button',{name:'확인한 내역 1건 등록',exact:true}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button',{name:'소비 내역',exact:true}).click();
    await expect(page.locator('.transaction-detail strong')).toHaveText(marker);
    results.push({flow:'persisted result reopens without inference, user confirms real API import',passed:true});
    await page.getByRole('button',{name:/^(설정|설정 열기)$/}).click();
    await expect(page.getByText('새 결제 알림이 도착하면 여기에 모여요.',{exact:true})).toBeVisible();
    results.push({flow:'successful import acknowledges only the current owner inbox record',passed:true});

    if(notification){
      expect(run('shell','run-as','app.speely.diary','cat','shared_prefs/speely_private_capture.xml')).toContain('notificationReceipts');
      run('shell','input','keyevent','3');
      const acknowledgedPid=run('shell','pidof','app.speely.diary').trim();
      if(!/^\d+$/.test(acknowledgedPid))throw new Error('Expected one app process before receipt recovery test');
      run('shell','run-as','app.speely.diary','kill','-9',acknowledgedPid);

      await expect.poll(()=>{
        try{
          return run('shell','pidof','app.speely.diary').trim();
        }catch{
          return '';
        }
      }).not.toBe(acknowledgedPid);

      run('shell','am','start','-W','-n','app.speely.diary/.MainActivity');

      page=await currentPage();
      page.setDefaultTimeout(20000);

      await page.getByRole('button',{name:/^(설정|설정 열기)$/}).click();

      await expect.poll(async()=>{
        await page.getByRole('button',{name:'알림 접근 상태 확인',exact:true}).click();
        return page.getByText('알림 전달 연결: 연결됨',{exact:true}).count();
      },{timeout:30000}).toBe(1);

      for(let i=0;i<5;i++){
        await page.getByRole('button',{name:'새로고침',exact:true}).click();
        await expect(page.getByText('새 결제 알림이 도착하면 여기에 모여요.',{exact:true})).toBeVisible();
        await new Promise(resolve=>setTimeout(resolve,1000));
      }

      results.push({
        flow:'acknowledged active notification stays absent after a second process death and listener reconnect',
        passed:true
      });
    }

    const pid=run('shell','pidof','app.speely.diary').trim();
    expect(run('logcat','-d',`--pid=${pid}`)).not.toContain(marker);
    results.push({flow:'source marker absent from app logs',passed:true});
    await page.getByRole('button',{name:/^(설정|설정 열기)$/}).click();
    await page.getByRole('button',{name:'이 계정에서 로그아웃',exact:true}).click();
    await expect(page.getByLabel('이름',{exact:true})).toBeVisible();
    results.push({flow:'native no-argument logout succeeds and leaves authenticated UI',passed:true});
  }
}catch(error){
  results.push({flow:'background capture',passed:false,error:String(error)});
  await page.screenshot({path:(process.env.SPEELY_ANDROID_AUTO_REPORT??'reports/android-background-eval.json').replace(/\.json$/,'.png')}).catch(()=>{});
  process.exitCode=1;
}
finally{
  await writeFile(process.env.SPEELY_ANDROID_AUTO_REPORT??'reports/android-background-eval.json',JSON.stringify({
    createdAt:new Date().toISOString(),
    provenance:fixture?'Separate test APK posts actual public OS notification after process death; actual model and confirmation/API flow; no real bank sample':process.env.SPEELY_ANDROID_NOTIFICATION_EXPECT_HIDDEN==='1'?'Actual OS-redacted Messages notification, actual access settings and guidance UI; no model inference or transaction registration verified':`synthetic OS SMS after Home and deliberate process kill on verified dedicated emulator, actual installed model and background Worker; ${notification?'Messages app notification capture, actual Settings access grant UI and SMS permission denied':permissionUi?'actual OS permission deny then allow':'permission pregranted'}, no reboot/force-stop qualification`,
    device:environment,
    results
  },null,2)+'\n');

  // Native taps start an instrumentation process; stop this test-only driver
  // before closing its adb transport so the instrumentation shell can finish.
  try{
    if(permissionUi||notification)run('shell','am','force-stop','com.microsoft.playwright.androiddriver');
  }
  finally{
    await device.close();
  }
}

console.log(results);
