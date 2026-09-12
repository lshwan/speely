import {test,expect} from '@playwright/test';
test('settings show real mail availability without claiming verification',async({page,isMobile})=>{
 await page.goto('/');await page.getByLabel('이름',{exact:true}).fill('인증테스터');await page.getByLabel('이메일',{exact:true}).fill(`verification-${crypto.randomUUID()}@example.test`);await page.getByLabel('비밀번호',{exact:true}).fill('verification-password-123!');await page.getByRole('button',{name:'내 가계부 만들기'}).click();
 await page.getByRole('button',{name:isMobile?'설정 열기':'설정',exact:true}).click();await expect(page.getByRole('heading',{name:'이메일 인증',exact:true})).toBeVisible();await expect(page.getByText('이메일 인증 발송을 준비 중이에요.',{exact:false})).toBeVisible();await expect(page.getByRole('button',{name:'인증 메일 요청',exact:true})).toHaveCount(0);
});
test('verification link requires account login and removes its token before login',async({page})=>{
 const token='b'.repeat(64);await page.goto('/#verify='+token);await expect(page.getByText('이메일 인증을 계속하려면 해당 계정으로 로그인해 주세요.')).toBeVisible();await expect(page.getByRole('button',{name:'로그인',exact:true})).toBeVisible();await expect(page).toHaveURL(/\/$/);
 expect(await page.evaluate(()=>JSON.stringify({...localStorage}))).not.toContain(token);
});
