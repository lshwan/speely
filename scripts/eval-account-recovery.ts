import {chromium,devices,expect} from '@playwright/test';
import {writeFile,mkdir} from 'node:fs/promises';
import {createApp} from '../server/app';
import {registerStaticWeb} from '../server/static-web';
import {Store} from '../server/store';
const browser=await chromium.launch();
const results:Array<Record<string,unknown>>=[];
try{
 for(const mobile of [false,true]){
  const store=new Store(),mail:Array<{kind:string;to:string;token:string}>=[];
  const {app}=await createApp({store,origins:['http://127.0.0.1:4194'],verificationMail:{sendVerification:async m=>{mail.push({...m,kind:'verify'});}},recoveryMail:{sendPasswordReset:async m=>{mail.push({...m,kind:'recover'});}}});
  await registerStaticWeb(app,'dist');
  const context=await browser.newContext(mobile?devices['iPhone 13']:{}),page=await context.newPage();
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  try{
   await app.listen({host:'127.0.0.1',port:4194});
   const target='http://127.0.0.1:4194',email=`recovery-${crypto.randomUUID()}@example.test`,password='original-password-123!',next='replacement-password-456!';
   await page.goto(target);await page.getByLabel('이름',{exact:true}).fill('복구 시험');await page.getByLabel('이메일',{exact:true}).fill(email);await page.getByLabel('비밀번호',{exact:true}).fill(password);await page.getByRole('button',{name:'내 가계부 만들기'}).click();
   await expect(page.locator('.big-money')).toHaveText('0원');
   const owner=String(store.db.prepare('SELECT id FROM users WHERE email=?').get(email)!.id);
   await page.getByRole('button',{name:mobile?'설정 열기':'설정',exact:true}).click();
   await page.getByLabel('인증 요청용 현재 비밀번호').fill(password);await page.getByRole('button',{name:'인증 메일 요청',exact:true}).click();await expect(page.getByRole('status').filter({hasText:'가입 이메일로 인증 메일을 보냈어요'})).toBeVisible();
   expect(mail).toHaveLength(1);expect(mail[0].to).toBe(email);
   await page.getByRole('button',{name:'이 계정에서 로그아웃',exact:true}).click();await expect(page.getByRole('button',{name:'내 가계부 만들기'})).toBeVisible();
   await page.goto(target+'/#verify='+mail[0].token);await page.getByLabel('이메일',{exact:true}).fill(email);await page.getByLabel('비밀번호',{exact:true}).fill(password);await page.getByRole('button',{name:'로그인',exact:true}).click();
   await page.getByRole('button',{name:'이 이메일 인증하기'}).click();await expect(page.getByText('이메일 인증 완료',{exact:true})).toBeVisible();
   expect(store.db.prepare('SELECT email FROM verified_emails WHERE user_id=?').get(owner)?.email).toBe(email);
   await page.getByRole('button',{name:'가계부로 돌아가기'}).click();await page.getByRole('button',{name:mobile?'설정 열기':'설정',exact:true}).click();await page.getByRole('button',{name:'이 계정에서 로그아웃',exact:true}).click();
   await page.getByRole('button',{name:'비밀번호를 잊으셨나요?'}).click();await page.getByLabel('가입 이메일').fill(email);await page.getByRole('button',{name:'복구 안내 요청'}).click();await expect(page.getByRole('status')).toContainText('인증된 계정이면');expect(mail).toHaveLength(2);expect(mail[1].kind).toBe('recover');expect(mail[1].to).toBe(email);
   await page.goto(target+'/#recover='+mail[1].token);await page.getByLabel('새 비밀번호',{exact:true}).fill(next);await page.getByLabel('새 비밀번호 확인',{exact:true}).fill(next);await page.getByRole('button',{name:'새 비밀번호 저장'}).click();await expect(page.getByRole('status')).toContainText('비밀번호를 변경했어요');
   expect(store.db.prepare('SELECT count(*) AS n FROM sessions WHERE user_id=?').get(owner)?.n).toBe(0);expect(store.db.prepare('SELECT count(*) AS n FROM password_reset_grants').get()?.n).toBe(0);
   await page.getByRole('button',{name:'로그인 화면으로 돌아가기'}).click();await page.getByLabel('이메일',{exact:true}).fill(email);await page.getByLabel('비밀번호',{exact:true}).fill(password);await page.getByRole('button',{name:'로그인',exact:true}).click();await expect(page.getByRole('alert')).toContainText('이메일 또는 비밀번호');
   await page.getByLabel('비밀번호',{exact:true}).fill(next);await page.getByRole('button',{name:'로그인',exact:true}).click();await expect(page.locator('.big-money')).toHaveText('0원');expect(errors).toEqual([]);
   results.push({viewport:mobile?'mobile Chromium emulation':'desktop Chromium',passed:true,verificationMessages:1,recoveryMessages:1,verifiedEmailMatches:true,resetGrantConsumed:true,sessionsAfterReset:0,oldPasswordRejected:true,newPasswordLogin:true,pageErrors:0});
  }finally{await context.close();await app.close();store.close();}
 }
}finally{
 await browser.close();await mkdir('reports',{recursive:true});await writeFile('reports/account-recovery-browser.json',JSON.stringify({completed:results.length===2,scope:'Compiled app + actual API, SQLite and scrypt; in-memory mail adapter. No external mail provider, physical device or native deep link verification.',results},null,2)+'\n');
}
console.log('Account recovery browser flow passed for desktop and mobile; mail delivery used an in-memory adapter.');
