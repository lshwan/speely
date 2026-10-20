import {_android,expect,type AndroidDevice} from '@playwright/test';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {androidTestDevice} from './android-test-device';
import {verifyRecordedWebBuildEvidence} from '../../build/web-build-evidence';
import {DatabaseSync} from 'node:sqlite';

const exec=promisify(execFile);

const adb='/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const serial='emulator-5556';

const adbTimeout=Number(process.env.SPEELY_ADB_TIMEOUT_MS??60000);

if(!Number.isInteger(adbTimeout)||adbTimeout<1000||adbTimeout>60000)
  throw new Error('ADB timeout must be 1000..60000 ms');

const reportPath=process.env.SPEELY_ANDROID_CHAT_REPORT??'reports/android-chat-eval.json';

const runAdb=(...args:string[])=>exec(adb,['-s',serial,...args],{timeout:adbTimeout});

await mkdir('.cache',{recursive:true});

await mkdir('reports',{recursive:true});

if(!process.env.SPEELY_SERVER_MODEL)throw new Error('Actual SPEELY_SERVER_MODEL is required');

const dbPath=`.cache/android-chat-${Date.now()}.sqlite`;

let device:AndroidDevice|undefined;

let testedDevice:Awaited<ReturnType<typeof androidTestDevice>>|undefined;

let webBuildEvidence:unknown;

const results:{flow:string;passed:boolean;error?:string;commandTimedOut?:boolean}[]=[];

let port:string|undefined;

const server=spawn(process.execPath,['--import','tsx','server/index.ts'],{
  env:{
    ...process.env,
    PORT:'0',
    SPEELY_DB:dbPath,
    SPEELY_ORIGINS:'https://localhost',
    SPEELY_SERVER_MODEL:process.env.SPEELY_SERVER_MODEL
  },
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
  console.log('Building Android chat test app',testedDevice);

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

  device=(await _android.devices()).find(d=>d.serial()===serial);
  if(!device)throw new Error('Isolated emulator unavailable');

  const connectPage=async()=>{
    let pid='';

    for(let attempt=0;attempt<40;attempt++){
      try{
        pid=(await runAdb('shell','pidof','app.speely.diary')).stdout.trim();
      }catch(error){
        if(!error||typeof error!=='object'||!('code' in error)||error.code!==1)throw error;
      }

      if(/^\d+$/.test(pid))break;
      await new Promise(resolve=>setTimeout(resolve,250));
    }

    if(!/^\d+$/.test(pid))throw Error('Current app PID missing');
    return await(await device!.webView({socketName:`webview_devtools_remote_${pid}`})).page();
  };

  let page=await connectPage();
  page.setDefaultTimeout(30000);

  const email=`native-chat-${crypto.randomUUID()}@example.test`;
  await page.getByLabel('이름',{exact:true}).fill('네이티브채팅테스터');
  await page.getByLabel('이메일',{exact:true}).fill(email);
  await page.getByLabel('비밀번호',{exact:true}).fill('native-chat-password-123!');
  await page.getByRole('button',{name:'내 가계부 만들기'}).click();
  await expect(page.getByRole('heading',{name:'우리의 소비 다이어리'})).toBeVisible();
  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
  await page.getByRole('button',{name:'직접 기록',exact:true}).click();
  await page.getByLabel('어디에서',{exact:true}).fill('스타벅스');
  await page.getByLabel('카드·결제 수단',{exact:true}).fill('삼성');
  await page.getByLabel('금액',{exact:true}).fill('5500');
  await page.getByRole('combobox',{name:'카테고리',exact:true}).selectOption('카페');
  await page.getByRole('button',{name:'기록 저장',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('textbox',{name:'원하는 다이어리 디자인',exact:true}).fill('복숭아 테마로 바꿔 줘. 기존 요소는 유지해.');
  await page.getByRole('button',{name:'디자인 생성',exact:true}).click();
  await expect(page.locator('.app')).toHaveClass(/theme-peach/,{timeout:120000});
  await expect(page.locator('.widget')).toHaveCount(5);
  const existing=await page.locator('.widget').evaluateAll(nodes=>nodes.map(node=>({text:node.textContent,style:node.getAttribute('style')})));
  const prompt=page.getByRole('textbox',{name:'원하는 다이어리 디자인',exact:true});

  await prompt.fill('기존 요소는 모두 그대로 유지해. 글꼴을 손글씨(hand)로 바꿔 줘. 제목이 작은 약속, 내용이 이번 주는 집밥 두 번인 메모(note)를 하나 추가해. 메모는 반 칸(half), 색상 #FFF2CC, 기울기 3도로 해 줘.');
  await prompt.blur();

  await page.getByRole('button',{name:'디자인 생성',exact:true}).click();
  await expect(page.locator('.widget')).toHaveCount(6,{timeout:120000});
  const note=page.locator('.widget').nth(5);

  await expect(note).toContainText('작은 약속');
  await expect(note).toContainText('이번 주는 집밥 두 번');

  await expect(page.locator('.diary-grid')).toHaveClass(/font-hand/);
  await expect(page.getByRole('button',{name:'디자인 생성',exact:true})).toBeEnabled();

  await prompt.fill('작은 약속 메모의 색상만 #E8DFF5로, 기울기만 -3도로 바꿔 줘. 제목, 내용, 크기, 조회 조건, 다른 요소와 글꼴과 테마는 그대로 유지해.');
  await prompt.blur();

  await page.getByRole('button',{name:'디자인 생성',exact:true}).click();
  await expect(note).toHaveCSS('background-color','rgb(232, 223, 245)',{timeout:120000});
  expect(await note.evaluate(node=>(node as HTMLElement).style.transform)).toBe('rotate(-3deg)');
  expect((await page.locator('.widget').evaluateAll(nodes=>nodes.map(node=>({text:node.textContent,style:node.getAttribute('style')})))).slice(0,5)).toEqual(existing);
  results.push({flow:'native UI -> actual server model -> theme, exact note and isolated style edit',passed:true});
  await page.getByRole('button',{name:'다이어리 꾸미기',exact:true}).click();
  await page.getByRole('button',{name:'변경 저장',exact:true}).click();
  await page.getByRole('button',{name:'소비 이야기',exact:true}).click();
  await page.getByRole('textbox',{name:'소비 질문',exact:true}).fill('이번 달 내가 카페에서 쓴 돈은 얼마야?');
  await page.getByRole('button',{name:'질문 보내기',exact:true}).click();
  await expect(page.locator('.message.assistant')).toContainText('5,500원',{timeout:120000});
  await page.getByRole('button',{name:'다이어리에 담기',exact:true}).click();
  await expect(page.locator('.widget')).toHaveCount(7);
  await expect(page.locator('.inspector').getByRole('combobox',{name:'소비 기간',exact:true})).toHaveValue('this-month');
  await expect(page.locator('.inspector').getByRole('combobox',{name:'카테고리',exact:true})).toHaveValue('카페');
  await page.locator('.inspector').getByRole('button',{name:'꾸민 다이어리 저장',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('저장');

  await runAdb('shell','am','force-stop','app.speely.diary');
  await runAdb('shell','am','start','-n','app.speely.diary/.MainActivity');

  page=await connectPage();
  page.setDefaultTimeout(30000);

  await expect(page.getByRole('heading',{name:'우리의 소비 다이어리',exact:true})).toBeVisible({timeout:30000});
  await expect(page.locator('.app')).toHaveClass(/theme-peach/);
  await expect(page.locator('.widget')).toHaveCount(7);
  const db=new DatabaseSync(dbPath,{readOnly:true});

  try{
    const user=db.prepare('SELECT id FROM users WHERE email=?').get(email)!;
    const saved=db.prepare('SELECT payload FROM dashboards WHERE user_id=?').get(String(user.id))!;
    const doc=JSON.parse(String(saved.payload));

    expect(doc.widgets).toHaveLength(7);
    expect(doc.font).toBe('hand');
    expect(doc.theme).toBe('peach');

    expect(doc.widgets[5]).toMatchObject({kind:'note',title:'작은 약속',content:'이번 주는 집밥 두 번',width:'half',color:'#E8DFF5',rotation:-3});
    expect(doc.widgets.at(-1).query).toMatchObject({period:'this-month',ownerId:null,consumerId:user.id,payerId:null,category:'카페',merchant:null});
    expect(doc.widgets.at(-1).query.groupCategoryId??null).toBeNull();
  }finally{
    db.close();
  }

  results.push({
    flow:'actual model query -> native diary save -> persisted query after process restart',
    passed:true
  });

  await expect(page.locator('.widget').nth(5)).toContainText('이번 주는 집밥 두 번');
  await page.screenshot({path:'reports/android-diary-chat-restored.png'});
  await verifyRecordedWebBuildEvidence(webBuildEvidence);
  await page.getByRole('button',{name:/^(설정|설정 열기)$/}).click();
  await page.getByRole('button',{name:'이 계정에서 로그아웃',exact:true}).click();
  await expect(page.getByLabel('이름',{exact:true})).toBeVisible();
  results.push({flow:'native logout',passed:true});
}catch(error){
  results.push({
    flow:'Android chat test',
    passed:false,
    error:String(error),
    commandTimedOut:!!(error&&typeof error==='object'&&'killed' in error&&error.killed)
  });

  process.exitCode=1;
}
finally{
  await writeFile(reportPath,JSON.stringify({
    testedDevice,
    webBuildEvidence,
    serverPid:server.pid,
    serverModel:process.env.SPEELY_SERVER_MODEL,
    createdAt:new Date().toISOString(),
    dbPath,
    deviceConnected:!!device,
    provenance:'Dedicated Android emulator, actual native app/API/SQLite; synthetic account, native design/chat UI and process restart; actual server model for design and Jev for chat, no physical device',
    results
  },null,2)+'\n');

  try{
    await device?.close();
    if(port)await runAdb('reverse','--remove',`tcp:${port}`).catch(()=>{});
  }finally{
    server.kill('SIGTERM');
  }
}

console.log(results);

// Android discovery can retain a channel after process-restart failures.
// The report and API/ADB cleanup above must finish before closing this CLI.
process.exit(Number(process.exitCode??0));
