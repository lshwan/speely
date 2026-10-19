import {androidTestDevice} from './android-test-device';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const exec=promisify(execFile);

const serial='emulator-5556';

const adb='/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const runAdb=(...args:string[])=>exec(adb,['-s',serial,...args],{timeout:60000});

async function pcEntryHash(){
  try{
    return createHash('sha256').update(await readFile('dist/index.html')).digest('hex');
  }catch(error){
    if((error as NodeJS.ErrnoException).code==='ENOENT')return null;
    throw error;
  }
}

const background=process.env.SPEELY_ANDROID_CAPTURE_MODE==='background';

const notification=process.env.SPEELY_ANDROID_CAPTURE_SOURCE==='notification';

const expectHidden=process.env.SPEELY_ANDROID_NOTIFICATION_EXPECT_HIDDEN==='1';

const fixture=process.env.SPEELY_ANDROID_NOTIFICATION_PROVIDER==='fixture';

if(fixture&&(!notification||expectHidden))
  throw new Error('Public notification fixture requires normal notification mode');

if(expectHidden&&!notification)throw new Error('Hidden-content test requires notification mode');

if(notification&&(!background||process.env.SPEELY_ANDROID_SMS_PERMISSION==='ui'))
  throw new Error('Notification UI requires background mode without SMS permission UI');

const uiScript=background?'scripts/device/android/eval-android-background.ts':'scripts/device/android/eval-android-auto.ts';

const dbPath=`.cache/android-auto-${Date.now()}.sqlite`;

const uiReport=`.cache/android-auto-ui-${Date.now()}.json`;

let port:string|undefined;

const report:Record<string,unknown>={
  createdAt:new Date().toISOString(),
  dbPath,
  uiReport,
  passed:false,
  provenance:fixture?'Dedicated Android emulator, separate test APK posts public synthetic OS notification; actual background model, confirmation UI and API/SQLite; no real issuer qualification':expectHidden?'Dedicated Android emulator, actual OS-redacted Messages notification and guidance UI; no model inference or transaction registration verified':`Dedicated Android emulator, actual synthetic OS SMS and ${background?'background Worker after process kill':'foreground'} device LLM, confirmation UI and isolated API/SQLite checks; no real issuer or physical device qualification`
};

const server=spawn(process.execPath,['--import','tsx','server/index.ts'],{
  env:{...process.env,PORT:'0',SPEELY_DB:dbPath,SPEELY_ORIGINS:'https://localhost',SPEELY_SERVER_MODEL:''},
  stdio:['ignore','inherit','inherit','ipc']
});

try{
  const origin=await new Promise<string>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('API startup timeout')),30000);

    server.on('error',e=>{
      clearTimeout(timer);
      reject(e);
    });

    server.on('exit',code=>{
      clearTimeout(timer);
      reject(new Error(`API exited ${code}`));
    });

    server.on('message',m=>{
      if(m&&typeof m==='object'&&'type' in m&&m.type==='ready'&&'address' in m&&typeof m.address==='string'){
        clearTimeout(timer);
        resolve(m.address);
      }
    });
  });

  port=new URL(origin).port;
  await runAdb('wait-for-device');
  const bootDeadline=Date.now()+180000;

  while((await runAdb('shell','getprop','sys.boot_completed')).stdout.trim()!=='1'){
    if(Date.now()>bootDeadline)throw new Error('Dedicated emulator boot timeout');
    await new Promise(resolve=>setTimeout(resolve,1000));
  }

  report.device=await androidTestDevice(runAdb);
  const webIndexBefore=await pcEntryHash();
  console.log('Building isolated automatic collection UI test');

  await exec('npx',['tsx','scripts/build/native-debug.ts'],{
    env:{...process.env,SPEELY_NATIVE_PLATFORM:'android',SPEELY_API_ORIGIN:origin},
    timeout:600000,
    maxBuffer:5_000_000
  });

  const webIndexAfter=await pcEntryHash();
  if(webIndexBefore!==webIndexAfter)throw new Error('Native build changed the PC preview entry');

  report.pcBuildUnchanged=true;
  report.pcBuildPresent=webIndexBefore!==null;

  await exec('./gradlew',['assembleDebug'],{
    cwd:'android',
    env:{...process.env,JAVA_HOME:'/Applications/Android Studio.app/Contents/jbr/Contents/Home'},
    timeout:600000,
    maxBuffer:5_000_000
  });

  if(fixture){
    await exec('./gradlew',[':app:assembleDebugAndroidTest'],{
      cwd:'android',
      env:{...process.env,JAVA_HOME:'/Applications/Android Studio.app/Contents/jbr/Contents/Home'},
      timeout:600000,
      maxBuffer:5_000_000
    });

    await runAdb('install','-r','android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk');
    await runAdb('shell','pm','grant','app.speely.diary.test','android.permission.POST_NOTIFICATIONS');
    await runAdb('shell','am','broadcast','--include-stopped-packages','-n','app.speely.diary.test/app.speely.diary.NotificationFixtureReceiver','--es','fixture','synthetic','--es','action','clear');
    report.notificationProvider='separate synthetic test APK';
  }

  await runAdb('install','-r','android/app/build/outputs/apk/debug/app-debug.apk');
  const packageInfo=(await runAdb('shell','dumpsys','package','app.speely.diary')).stdout;
  const targetSdk=Number(packageInfo.match(/targetSdk=(\d+)/)?.[1]);
  if(!Number.isInteger(targetSdk)||targetSdk<36)throw new Error('Installed APK does not target API 36 or higher');
  report.appTargetSdk=targetSdk;
  await runAdb('reverse',`tcp:${port}`,`tcp:${port}`);
  await runAdb('shell','am','force-stop','app.speely.diary');

  if(notification){
    await runAdb('shell','pm','revoke','app.speely.diary','android.permission.RECEIVE_SMS');
    await runAdb('shell','cmd','notification','disallow_listener','app.speely.diary/.FinancialNotificationListener');
    report.captureSource='notification';
  }

  if(background&&process.env.SPEELY_ANDROID_SMS_PERMISSION==='ui'){
    await runAdb('shell','pm','revoke','app.speely.diary','android.permission.RECEIVE_SMS');
    await runAdb('shell','pm','clear-permission-flags','app.speely.diary','android.permission.RECEIVE_SMS','user-set','user-fixed');
    report.smsPermissionReset=true;
  }

  if(background&&process.env.SPEELY_ANDROID_PREPARE_MODEL==='1'){
    await runAdb('shell','run-as','app.speely.diary','rm','-f','files/speely-models/extractor-v1.gguf','files/speely-models/extractor-v1.gguf.part');
    report.freshModelPreparation=true;
  }

  await runAdb('shell','am','start','-n','app.speely.diary/.MainActivity');

  // Revoking permissions can asynchronously kill the first Activity process.
  // Retry only when pidof proves it has exited, and wait for this PID's WebView.
  const readyDeadline=Date.now()+30000;
  let restarts=0;

  while(true){
    const pid=await runAdb('shell','pidof','app.speely.diary').then(r=>r.stdout.trim()).catch(()=> '');

    if(pid&&/^\d+$/.test(pid)&&(await runAdb('shell','cat','/proc/net/unix')).stdout.includes(`@webview_devtools_remote_${pid}`))
      break;

    if(Date.now()>readyDeadline)throw new Error('Installed Activity WebView did not become ready');

    if(!pid){
      if(restarts++>=3)throw new Error('Installed Activity repeatedly exited');
      await runAdb('shell','am','start','-W','-n','app.speely.diary/.MainActivity');
    }

    await new Promise(resolve=>setTimeout(resolve,500));
  }

  report.activityRestarts=restarts;
  console.log('Running actual SMS/model/UI flow');
  const outcome=await exec('npx',['tsx',uiScript],{env:{...process.env,SPEELY_ANDROID_AUTO_REPORT:uiReport},timeout:600000,maxBuffer:3_000_000});
  console.log(outcome.stdout);
  report.ui=JSON.parse(await readFile(uiReport,'utf8'));
  const db=new DatabaseSync(dbPath,{readOnly:true});

  try{
    const users=db.prepare('SELECT id FROM users').all();
    const rows=db.prepare('SELECT owner_id,payload FROM transactions').all();

    if(expectHidden){
      if(users.length!==1||rows.length!==0)throw new Error('Hidden notification must not create any transaction');
      report.persisted={rows:0,reason:'OS redacted notification; explicit limited test'};
    }else{
      if(users.length!==1||rows.length!==1)throw new Error('Expected exactly one test account and transaction');
      const transaction=JSON.parse(String(rows[0].payload));
      const source=notification?'notification':'sms';

      if(rows[0].owner_id!==users[0].id||transaction.merchant!=='AUTOCAPTURECAFE'||transaction.amount!==9000||transaction.source!==source||transaction.kind!=='purchase')
        throw new Error('Persisted transaction mismatch');

      report.persisted={rows:1,amount:9000,source,ownerMatches:true};
    }
  }finally{
    db.close();
  }

  const modelPath='files/speely-models/extractor-v1.gguf';
  const modelSha=(await runAdb('shell','run-as','app.speely.diary','sha256sum',modelPath)).stdout.trim().split(/\s+/)[0];
  const modelBytes=Number((await runAdb('shell','run-as','app.speely.diary','stat','-c','%s',modelPath)).stdout.trim());

  if(modelSha!=='9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031'||modelBytes!==639446688)
    throw new Error('Installed model checksum/size mismatch');

  report.deviceModel={sha256:modelSha,bytes:modelBytes};
  const hashes:Record<string,string>={};

  for(const path of ['app/App.tsx','app/native/capture.ts',uiScript,'android/app/src/main/java/app/speely/diary/CaptureReadWorker.java','android/app/src/main/java/app/speely/diary/CaptureReadScheduler.java','android/app/src/main/java/app/speely/diary/CaptureStore.java','android/app/src/main/java/app/speely/diary/FinancialCapturePlugin.java'])
    hashes[path]=createHash('sha256').update(await readFile(path)).digest('hex');

  report.sourceHashes=hashes;
  report.passed=true;
}catch(error){
  report.error=String(error);

  try{
    report.ui=JSON.parse(await readFile(uiReport,'utf8'));
  }catch{}

  process.exitCode=1;
}
finally{
  server.kill('SIGTERM');

  await new Promise<void>(resolve=>{
    if(server.exitCode!==null){
      resolve();
      return;
    }

    const timer=setTimeout(()=>{
      server.kill('SIGKILL');
      resolve();
    },5000);

    server.once('exit',()=>{
      clearTimeout(timer);
      resolve();
    });
  });

  if(port)await runAdb('reverse','--remove',`tcp:${port}`).catch(()=>{});

  if(fixture)
    await runAdb('shell','am','broadcast','--include-stopped-packages','-n','app.speely.diary.test/app.speely.diary.NotificationFixtureReceiver','--es','fixture','synthetic','--es','action','clear').catch(()=>{});

  await writeFile(fixture?'reports/android-notification-public-eval.json':expectHidden?'reports/android-notification-hidden-eval.json':notification?'reports/android-notification-ui-isolated-eval.json':background?'reports/android-background-isolated-eval.json':'reports/android-auto-isolated-eval.json',JSON.stringify(report,null,2)+'\n');
}

console.log(report);
