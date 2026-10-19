import {tableRaw} from '../../../experiments/corpus/extraction-table';
import {extractionInputs} from '../../../domain/extraction/extraction-batch';
import {verifyRecordedWebBuildEvidence} from '../../build/web-build-evidence';
import {_android,expect,type AndroidDevice} from '@playwright/test';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {androidTestDevice} from './android-test-device';

const exec=promisify(execFile);

const adb='/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const serial='emulator-5556';

const adbTimeout=Number(process.env.SPEELY_ADB_TIMEOUT_MS??60000);

if(!Number.isInteger(adbTimeout)||adbTimeout<1000||adbTimeout>60000)
  throw new Error('ADB timeout must be 1000..60000 ms');

const missingYear=process.env.SPEELY_ANDROID_CASE==='missing-year';

const reportPath=process.env.SPEELY_ANDROID_FAILURE_REPORT??(missingYear?'reports/android-missing-year-eval.json':'reports/android-extraction-failure-eval.json');

const runAdb=(...args:string[])=>exec(adb,['-s',serial,...args],{timeout:adbTimeout});

await mkdir('.cache',{recursive:true});

await mkdir('reports',{recursive:true});

const dbPath=`.cache/android-extraction-failure-${Date.now()}.sqlite`;

let device:AndroidDevice|undefined;

let testedDevice:Awaited<ReturnType<typeof androidTestDevice>>|undefined;

let testedViewport:{width:number;height:number}|undefined;

const connectedPids:string[]=[];

const results:{flow:string;passed:boolean;error?:string;commandTimedOut?:boolean}[]=[];

let webBuildEvidence:unknown;

let port:string|undefined;

let connectionTimedOut=false;

const fixtureName=missingYear?'synthetic-missing-year':'synthetic-long-table';

const raw=missingYear?'신한카드 승인 5,000원 KRW 카페테스트 09/08 12:00 일시불':tableRaw;

let modelHash:string|undefined;

let failurePosition:{index:number;count:number}|undefined;

async function connectionDeadline<T>(label:string,work:Promise<T>,milliseconds=60000):Promise<T>{
  console.log(label);
  let timer:ReturnType<typeof setTimeout>|undefined;

  try{
    return await Promise.race([work,new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>{
        connectionTimedOut=true;
        reject(new Error(`${label}: connection deadline exceeded`));
      },milliseconds);
    })]);
  }
  finally{
    clearTimeout(timer);
  }
}

_android.setDefaultTimeout(30000);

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

  testedDevice=await androidTestDevice(runAdb);
  console.log('Building Android extraction failure test app',testedDevice);

  await exec('npx',['tsx','scripts/build/native-debug.ts'],{
    env:{...process.env,SPEELY_NATIVE_PLATFORM:'android',SPEELY_API_ORIGIN:origin},
    maxBuffer:5_000_000,
    timeout:600000
  });

  webBuildEvidence=JSON.parse(await readFile('android/app/src/main/assets/public/speely-web-build.json','utf8'));
  await verifyRecordedWebBuildEvidence(webBuildEvidence);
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
  await runAdb('shell','am','start','-n','app.speely.diary/.MainActivity');

  device=(await connectionDeadline('Connecting Android automation',_android.devices())).find(d=>d.serial()===serial);
  if(!device)throw new Error('Isolated emulator unavailable');

  const connectPage=()=>connectionDeadline('Connecting current app WebView',(async()=>{
    let pid='';

    for(let attempt=0;attempt<40;attempt++){
      pid=(await runAdb('shell','pidof','app.speely.diary').catch(()=>({stdout:''}))).stdout.trim();
      if(/^\d+$/.test(pid))break;
      await new Promise(resolve=>setTimeout(resolve,250));
    }

    if(!/^\d+$/.test(pid))throw new Error('Current app process unavailable');

    console.log('Selecting current WebView process',pid);
    connectedPids.push(pid);

    return await(await device!.webView({socketName:`webview_devtools_remote_${pid}`})).page();
  })());

  let page=await connectPage();
  page.setDefaultTimeout(30000);

  testedViewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
  await page.getByLabel('이름',{exact:true}).fill('Android Failure Tester');
  await page.getByLabel('이메일',{exact:true}).fill(`android-extraction-failure-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
  await page.getByRole('button',{name:'내 가계부 만들기'}).click();
  await expect(page.getByRole('heading',{name:'우리의 소비 다이어리'})).toBeVisible();
  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
  await page.getByLabel('카드 사용 원문',{exact:true}).fill(raw);
  await page.getByRole('button',{name:'이 기기에서 내역 읽기',exact:true}).click();

  if(missingYear){
    await expect(page.locator('.draft')).toHaveCount(1,{timeout:360000});
    const draft=page.locator('.draft');
    await expect(draft.getByLabel('날짜',{exact:true})).toHaveValue('');
    await expect(draft.getByLabel('가맹점',{exact:true})).toHaveValue('카페테스트');
    await expect(draft.getByLabel('금액',{exact:true})).toHaveValue('5000');

    await draft.scrollIntoViewIfNeeded();
    await page.screenshot({path:'reports/android-missing-year.png'});

    await page.getByRole('button',{name:'확인한 내역 1건 등록',exact:true}).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(draft.getByLabel('날짜',{exact:true})).toHaveValue('');

    results.push({
      flow:'actual native model review preserves empty date, merchant and amount; missing-date submit stays in review',
      passed:true
    });

    modelHash=(await runAdb('shell','run-as','app.speely.diary','sha256sum','files/speely-models/extractor-v1.gguf')).stdout.trim().split(/\s+/)[0];
    expect(modelHash).toBe('9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031');
    results.push({flow:'installed native 0.6B file hash verified',passed:true});
    const db=new DatabaseSync(dbPath,{readOnly:true});

    try{
      expect(db.prepare('SELECT COUNT(*) AS n FROM transactions').get()?.n).toBe(0);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toHaveLength(0);
    }finally{
      db.close();
    }

    results.push({flow:'independent SQLite has zero transactions and no foreign-key errors',passed:true});
  }else{
    const context=page.getByRole('region',{name:'읽지 못한 원문 확인'});
    await expect(context).toBeVisible({timeout:360000});
    // This message is emitted only after native completion returns and parsing succeeds with no transactions.
    // Startup, download, schema, or timeout errors must not count as inference evidence.
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('결제 내역을 찾지 못했어요. 원문을 확인해 주세요.');
    const heading=await context.getByRole('heading').innerText();
    const position=heading.match(/(\d+)\/(\d+)/);
    expect(position).not.toBeNull();
    failurePosition={index:Number(position![1]),count:Number(position![2])};
    const sections=extractionInputs(raw);
    expect(failurePosition.count).toBe(sections.length);
    expect(failurePosition.index).toBeGreaterThan(0);
    expect(failurePosition.index).toBeLessThanOrEqual(sections.length);
    await context.getByText('읽지 못한 원문 보기',{exact:true}).click();
    expect(await context.locator('pre').textContent()).toBe(sections[failurePosition.index-1]);
    await expect(page.getByLabel('카드 사용 원문',{exact:true})).toHaveValue(raw);
    await expect(page.locator('.draft')).toHaveCount(0);
    await page.screenshot({path:'reports/android-extraction-failure.png'});

    results.push({
      flow:'actual native model failure exposes exact failed section and preserves the full editable source',
      passed:true
    });

    modelHash=(await runAdb('shell','run-as','app.speely.diary','sha256sum','files/speely-models/extractor-v1.gguf')).stdout.trim().split(/\s+/)[0];
    expect(modelHash).toBe('9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031');
    results.push({flow:'installed default native model SHA256 matches the selected 0.6B model',passed:true});
    const db=new DatabaseSync(dbPath,{readOnly:true});

    try{
      const rows=db.prepare('SELECT payload FROM transactions').all();
      expect(rows).toHaveLength(0);
    }finally{
      db.close();
    }

    results.push({
      flow:'independent API SQLite contains zero partially registered transactions after extraction failure',
      passed:true
    });

    await page.getByLabel('카드 사용 원문',{exact:true}).fill('새 합성 원문');
    await expect(context).toHaveCount(0);
    results.push({flow:'editing source clears the stale failure excerpt',passed:true});
  }
}catch(error){
  results.push({
    flow:'Android extraction failure test',
    passed:false,
    error:String(error),
    commandTimedOut:!!(error&&typeof error==='object'&&'killed' in error&&error.killed)
  });

  process.exitCode=1;
}
finally{
  await writeFile(reportPath,JSON.stringify({
    webBuildEvidence,
    serverPid:server.pid,
    createdAt:new Date().toISOString(),
    dbPath,
    deviceConnected:!!device,
    provenance:missingYear?'Synthetic missing-year input; actual Android native model UI and SQLite; native raw output not independently captured; not physical or issuer qualification':'synthetic long copied table; actual Android native default model/API/SQLite for passed stages; expected model failure UI, not extraction accuracy, physical device or issuer qualification',
    failurePosition,
    fixture:{name:fixtureName,sha256:createHash('sha256').update(raw).digest('hex')},
    modelHash,
    testedDevice,
    testedViewport,
    connectedPids,
    results
  },null,2)+'\n');

  // Close local services even if the device connection cleanup fails.
  try{
    await connectionDeadline('Closing Android automation',device?.close()??Promise.resolve(),15000).catch(()=>{});
    if(port)await runAdb('reverse','--remove',`tcp:${port}`).catch(()=>{});
  }finally{
    server.kill('SIGTERM');
  }
}

console.log(results);

// A timed-out Playwright channel may keep polling after its promise is abandoned.
// Report and API/ADB cleanup above finish before terminating this standalone CLI.
process.exit(connectionTimedOut?1:Number(process.exitCode??0));
