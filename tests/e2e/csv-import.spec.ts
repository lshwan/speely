import {test,expect} from '@playwright/test';
import {submitRegistration} from './helpers/registration';

test('malformed CSV stays editable and makes no model download or transaction write',async({page})=>{
  await page.goto('/');
  await page.getByLabel('이름',{exact:true}).fill('CSV 구조 시험');
  await page.getByLabel('이메일',{exact:true}).fill(`csv-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
  await submitRegistration(page);

  let modelDownloads=0,
    writes=0;

  page.on('request',request=>{
    if(request.url().includes('/models/'))modelDownloads++;
    if(request.method()==='POST'&&request.url().includes('/transactions'))writes++;
  });

  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
  const raw='날짜,가맹점,금액\n2026-09-09,"닫히지 않은 가맹점,5000원';
  await page.locator('input[type=file]').setInputFiles({name:'synthetic-broken.csv',mimeType:'text/csv',buffer:Buffer.from(raw)});
  await expect(page.getByLabel('카드 사용 원문')).toHaveValue(raw);
  await page.getByRole('button',{name:'이 기기에서 내역 읽기',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('CSV의 닫히지 않은 따옴표');
  await expect(page.getByLabel('카드 사용 원문')).toHaveValue(raw);
  await expect(page.getByLabel('카드 사용 원문')).toBeEditable();

  expect(modelDownloads).toBe(0);
  expect(writes).toBe(0);

  await page.getByRole('button',{name:'가져오기 닫기'}).click();
  await expect(page.locator('.big-money')).toContainText('0');
});
