import {test,expect} from '@playwright/test';

for(const committed of [true,false])test(`uncertain registration ${committed?'committed':'never sent'} preserves credentials for explicit login recovery`,async({page,context})=>{
 await page.goto('/');
 const email=`signup-loss-${crypto.randomUUID()}@example.test`,password='test-password-123!';
 await page.getByLabel('이름',{exact:true}).fill('가입 응답 시험');
 await page.getByLabel('이메일',{exact:true}).fill(email);
 await page.getByLabel('비밀번호',{exact:true}).fill(password);
 let writes=0;
 await page.route('**/api/auth/register',async route=>{
  writes++;
  if(committed){const response=await route.fetch();expect(response.status()).toBe(200);await context.clearCookies();}
  await route.abort('failed');
 });
 await page.getByRole('button',{name:'내 가계부 만들기',exact:true}).click();
 await expect(page.getByRole('status')).toContainText('가입이 완료되었을 수 있어요');
 if(committed)await page.screenshot({path:`reports/registration-response-${test.info().project.name}.png`,fullPage:true});
 expect((await page.request.get('/api/me')).status()).toBe(401);
 await page.getByRole('button',{name:'입력한 계정으로 로그인하기',exact:true}).click();
 await expect(page.getByLabel('이메일',{exact:true})).toHaveValue(email);
 await expect(page.getByLabel('비밀번호',{exact:true})).toHaveValue(password);
 const received=page.waitForResponse(r=>r.url().endsWith('/api/auth/login'));
 await page.getByRole('button',{name:'로그인',exact:true}).click();
 expect((await received).status()).toBe(committed?200:401);
 if(committed){
  await expect(page.locator('.big-money')).toHaveText('0원');
  const me=await(await page.request.get('/api/me')).json();expect(me.groups).toHaveLength(1);
 }else{
  await expect(page.getByRole('alert')).toContainText('이메일 또는 비밀번호');
  await page.getByRole('button',{name:'처음인가요? 계정 만들기'}).click();
  await page.getByLabel('이름',{exact:true}).fill('가입 응답 시험');
  await page.unroute('**/api/auth/register');
  await page.getByRole('button',{name:'내 가계부 만들기',exact:true}).click();
  await expect(page.locator('.big-money')).toHaveText('0원');
 }
 expect(writes).toBe(1);
 await page.reload();await expect(page.locator('.big-money')).toHaveText('0원');
});
