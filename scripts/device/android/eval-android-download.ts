import {_android,expect,type AndroidDevice} from '@playwright/test';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,writeFile} from 'node:fs/promises';
import {Store} from '../../../server/store';

const exec=promisify(execFile);

const adb='/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const serial='emulator-5556';

const adbTimeout=Number(process.env.SPEELY_ADB_TIMEOUT_MS??60000);

if(!Number.isInteger(adbTimeout)||adbTimeout<1000||adbTimeout>60000)
  throw new Error('ADB timeout must be 1000..60000 ms');

const reportPath=process.env.SPEELY_ANDROID_DOWNLOAD_REPORT??'reports/android-download-eval.json';

const runAdb=(...args:string[])=>exec(adb,['-s',serial,...args],{timeout:adbTimeout});

await mkdir('.cache',{recursive:true});

await mkdir('reports',{recursive:true});

const dbPath=`.cache/android-download-${Date.now()}.sqlite`;

let device:AndroidDevice|undefined;

let store:Store|undefined;

const results:{flow:string;passed:boolean;error?:string;commandTimedOut?:boolean}[]=[];

let port:string|undefined;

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

  for(let i=0;i<60;i++){
    if((await runAdb('shell','getprop','sys.boot_completed')).stdout.trim()==='1')break;
    if(i===59)throw new Error('Emulator boot timeout');
    await new Promise(r=>setTimeout(r,1000));
  }

  console.log('Building Android download test app');

  await exec('npx',['tsx','scripts/build/native-debug.ts'],{
    env:{...process.env,SPEELY_NATIVE_PLATFORM:'android',SPEELY_API_ORIGIN:origin},
    maxBuffer:5_000_000,
    timeout:600000
  });

  console.log('Native assets ready; compiling APK');

  await exec('./gradlew',['assembleDebug'],{
    cwd:'android',
    env:{...process.env,JAVA_HOME:'/Applications/Android Studio.app/Contents/jbr/Contents/Home'},
    maxBuffer:5_000_000,
    timeout:600000
  });

  console.log('APK ready; installing and opening test app');
  await runAdb('install','-r','android/app/build/outputs/apk/debug/app-debug.apk');
  await runAdb('reverse',`tcp:${port}`,`tcp:${port}`);
  await runAdb('shell','am','force-stop','app.speely.diary');
  await runAdb('shell','run-as','app.speely.diary','rm','-f','files/speely-models/extractor-v1.gguf');
  await runAdb('shell','am','start','-n','app.speely.diary/.MainActivity');

  device=(await _android.devices()).find(d=>d.serial()===serial);
  if(!device)throw new Error('Isolated emulator unavailable');

  let page=await(await device.webView({pkg:'app.speely.diary'})).page();
  page.setDefaultTimeout(30000);

  const email=`android-download-${crypto.randomUUID()}@example.test`;
  await page.getByLabel('이름',{exact:true}).fill('Android Download Tester');
  await page.getByLabel('이메일',{exact:true}).fill(email);
  await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
  await page.getByRole('button',{name:'내 가계부 만들기'}).click();
  await expect(page.getByRole('heading',{name:'우리의 소비 다이어리'})).toBeVisible();
  store=new Store(dbPath);
  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
  await page.getByRole('textbox',{name:'카드 사용 원문',exact:true}).fill('삼성카드 승인 9,000원 KRW 테스트식당 2026-09-08 12:30 일시불');
  await page.getByRole('button',{name:'이 기기에서 내역 읽기',exact:true}).click();
  await expect(page.locator('.drafts').or(page.getByRole('dialog').getByRole('alert'))).toBeVisible({timeout:240000});
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.draft')).toHaveCount(1);
  await expect(page.getByRole('textbox',{name:'가맹점',exact:true})).toHaveValue('테스트식당');
  await expect(page.getByRole('spinbutton',{name:'금액',exact:true})).toHaveValue('9000');
  expect(store.db.prepare('SELECT reserved_bytes,requests FROM model_download_usage').get()).toMatchObject({reserved_bytes:639446688,requests:1});

  results.push({
    flow:'fresh actual model installed through authenticated one-use native download; actual device LLM extracted synthetic purchase',
    passed:true
  });

  await page.getByRole('button',{name:'확인한 내역 1건 등록',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const transactions=store.db.prepare('SELECT payload FROM transactions').all();
  expect(transactions).toHaveLength(1);

  expect(JSON.parse(String(transactions[0].payload))).toMatchObject({amount:9000,merchant:'테스트식당'});
  results.push({flow:'user confirmation persisted one exact 9000 expense in real SQLite',passed:true});
  await page.screenshot({path:'reports/android-download.png'});
}catch(error){
  results.push({
    flow:'Android download test',
    passed:false,
    error:String(error),
    commandTimedOut:!!(error&&typeof error==='object'&&'killed' in error&&error.killed)
  });

  process.exitCode=1;
}
finally{
  await writeFile(reportPath,JSON.stringify({
    serverPid:server.pid,
    createdAt:new Date().toISOString(),
    dbPath,
    deviceConnected:!!device,
    provenance:'Android 35 emulator, actual native app/API/SQLite; synthetic account, fresh authenticated model download and actual native LLM extraction; no physical device',
    results
  },null,2)+'\n');

  try{
    store?.close();
    await device?.close();
    if(port)await runAdb('reverse','--remove',`tcp:${port}`).catch(()=>{});
  }finally{
    server.kill('SIGTERM');
  }
}

console.log(results);
