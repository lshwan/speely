import {_android,expect,type AndroidDevice} from '@playwright/test';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,writeFile} from 'node:fs/promises';
import {Store} from '../server/store';
import {DatabaseSync} from 'node:sqlite';
const exec=promisify(execFile);
const adb='/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';
const serial='emulator-5556';
const adbTimeout=Number(process.env.SPEELY_ADB_TIMEOUT_MS??60000);
if(!Number.isInteger(adbTimeout)||adbTimeout<1000||adbTimeout>60000)throw new Error('ADB timeout must be 1000..60000 ms');
const reportPath=process.env.SPEELY_ANDROID_CHAT_REPORT??'reports/android-chat-eval.json';
const runAdb=(...args:string[])=>exec(adb,['-s',serial,...args],{timeout:adbTimeout});
await mkdir('.cache',{recursive:true});await mkdir('reports',{recursive:true});
if(!process.env.SPEELY_SERVER_MODEL)throw new Error('Actual SPEELY_SERVER_MODEL is required');
const dbPath=`.cache/android-chat-${Date.now()}.sqlite`;
let device:AndroidDevice|undefined;let store:Store|undefined;
const results:{flow:string;passed:boolean;error?:string;commandTimedOut?:boolean}[]=[];
let port:string|undefined;
const server=spawn(process.execPath,['--import','tsx','server/index.ts'],{env:{...process.env,PORT:'0',SPEELY_DB:dbPath,SPEELY_ORIGINS:'https://localhost',SPEELY_SERVER_MODEL:process.env.SPEELY_SERVER_MODEL},stdio:['ignore','inherit','inherit','ipc']});
try{
  const origin=await new Promise<string>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('API startup timeout')),30000);
    server.on('error',e=>{clearTimeout(timer);reject(e);});server.on('exit',code=>{clearTimeout(timer);reject(new Error(`API exited ${code}`));});
    server.on('message',m=>{if(m&&typeof m==='object'&&'type' in m&&m.type==='ready'&&'address' in m&&typeof m.address==='string'){clearTimeout(timer);resolve(m.address);}});
  });
  port=new URL(origin).port;
  await runAdb('wait-for-device');
  for(let i=0;i<60;i++){if((await runAdb('shell','getprop','sys.boot_completed')).stdout.trim()==='1')break;if(i===59)throw new Error('Emulator boot timeout');await new Promise(r=>setTimeout(r,1000));}
  console.log('Building Android chat test app');
  await exec('npx',['tsx','scripts/native-debug.ts'],{env:{...process.env,SPEELY_NATIVE_PLATFORM:'android',SPEELY_API_ORIGIN:origin},maxBuffer:5_000_000,timeout:600000});
  console.log('Native assets ready; compiling APK');
  await exec('./gradlew',['assembleDebug'],{cwd:'android',env:{...process.env,JAVA_HOME:'/Applications/Android Studio.app/Contents/jbr/Contents/Home'},maxBuffer:5_000_000,timeout:600000});
  console.log('APK ready; installing and opening test app');
  await runAdb('install','-r','android/app/build/outputs/apk/debug/app-debug.apk');
  await runAdb('reverse',`tcp:${port}`,`tcp:${port}`);
  await runAdb('shell','am','force-stop','app.speely.diary');
  await runAdb('shell','am','start','-n','app.speely.diary/.MainActivity');
  device=(await _android.devices()).find(d=>d.serial()===serial);if(!device)throw new Error('Isolated emulator unavailable');
  let page=await(await device.webView({pkg:'app.speely.diary'})).page();page.setDefaultTimeout(30000);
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
  results.push({flow:'Android native HTTP -> actual server model -> generated diary',passed:true});
  await page.getByRole('button',{name:'다이어리 꾸미기',exact:true}).click();
  await page.getByRole('button',{name:'변경 저장',exact:true}).click();
  await page.getByRole('button',{name:'소비 이야기',exact:true}).click();
  await page.getByRole('textbox',{name:'소비 질문',exact:true}).fill('이번 달 내가 카페에서 쓴 돈은 얼마야?');
  await page.getByRole('button',{name:'질문 보내기',exact:true}).click();
  await expect(page.locator('.message.assistant')).toContainText('5,500원',{timeout:120000});
  await page.getByRole('button',{name:'다이어리에 담기',exact:true}).click();
  await expect(page.locator('.widget')).toHaveCount(6);
  await expect(page.locator('.inspector').getByRole('combobox',{name:'소비 기간',exact:true})).toHaveValue('this-month');
  await expect(page.locator('.inspector').getByRole('combobox',{name:'카테고리',exact:true})).toHaveValue('카페');
  await page.locator('.inspector').getByRole('button',{name:'꾸민 다이어리 저장',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('저장');
  await runAdb('shell','am','force-stop','app.speely.diary');await runAdb('shell','am','start','-n','app.speely.diary/.MainActivity');
  page=await(await device.webView({pkg:'app.speely.diary'})).page();page.setDefaultTimeout(30000);
  await expect(page.getByRole('heading',{name:'우리의 소비 다이어리',exact:true})).toBeVisible({timeout:30000});
  await expect(page.locator('.app')).toHaveClass(/theme-peach/);
  await expect(page.locator('.widget')).toHaveCount(6);
  const db=new DatabaseSync(dbPath,{readOnly:true});
  try{
    const user=db.prepare('SELECT id FROM users WHERE email=?').get(email)!;
    const saved=db.prepare('SELECT payload FROM dashboards WHERE user_id=?').get(String(user.id))!;
    const doc=JSON.parse(String(saved.payload));
    expect(doc.widgets.at(-1).query).toMatchObject({period:'this-month',ownerId:null,consumerId:user.id,payerId:null,category:'카페',merchant:null});
    expect(doc.widgets.at(-1).query.groupCategoryId??null).toBeNull();
  }finally{db.close();}
  results.push({flow:'actual model query -> native diary save -> persisted query after process restart',passed:true});
  await page.getByRole('button',{name:/^(설정|설정 열기)$/}).click();
  await page.getByRole('button',{name:'이 계정에서 로그아웃',exact:true}).click();
  await expect(page.getByLabel('이름',{exact:true})).toBeVisible();
  results.push({flow:'native logout',passed:true});
}catch(error){results.push({flow:'Android chat test',passed:false,error:String(error),commandTimedOut:!!(error&&typeof error==='object'&&'killed' in error&&error.killed)});process.exitCode=1;}
finally{
  await writeFile(reportPath,JSON.stringify({serverPid:server.pid,serverModel:process.env.SPEELY_SERVER_MODEL,createdAt:new Date().toISOString(),dbPath,deviceConnected:!!device,provenance:'Android 35 emulator, actual native app/API/SQLite; synthetic account, native design/chat UI and process restart; actual server model, no physical device',results},null,2)+'\n');
  try{store?.close();await device?.close();if(port)await runAdb('reverse','--remove',`tcp:${port}`).catch(()=>{});}finally{server.kill('SIGTERM');}
}
console.log(results);
