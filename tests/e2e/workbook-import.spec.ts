import {test,expect} from '@playwright/test';
import {utils,write} from 'xlsx';
import {submitRegistration} from './helpers/registration';
test('Excel worker preserves all amount columns locally and a rejected file keeps the source',async({page},testInfo)=>{
 await page.goto('/');
 if(testInfo.config.metadata.compiled){
  await expect(page.locator('script[type=module]')).toHaveAttribute('src',/^\/assets\//);
  expect(await page.evaluate(()=>crossOriginIsolated)).toBe(true);
 }
 await page.getByLabel('이름',{exact:true}).fill('엑셀 시험');
 await page.getByLabel('이메일',{exact:true}).fill(`xlsx-${crypto.randomUUID()}@example.test`);
 await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');await submitRegistration(page);
 await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
 const book=utils.book_new();utils.book_append_sheet(book,utils.aoa_to_sheet([['가맹점','이용금액','결제원금'],['PRIVATE_SYNTHETIC_MERCHANT',30000,10000]]),'명세서');
 const bodies:string[]=[];page.on('request',r=>{if(r.postData())bodies.push(r.postData()!);});
 const source=page.getByLabel('카드 사용 원문');
 for(const type of ['xls','xlsx'] as const){
  await page.locator('input[type=file]').setInputFiles({name:`synthetic.${type}`,mimeType:'application/octet-stream',buffer:write(book,{type:'buffer',bookType:type})});
  await expect(source).toHaveValue('"가맹점","이용금액","결제원금"\n"PRIVATE_SYNTHETIC_MERCHANT","30000","10000"');
  await expect(page.getByRole('heading',{name:'표를 한 번 확인하고 가져오기'})).toBeVisible();
  await expect(page.getByRole('button',{name:'이 기기에서 열 제안',exact:true})).toBeEnabled();
 }
 await page.locator('input[type=file]').setInputFiles({name:'invalid.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('invalid workbook')});
 await expect(page.getByRole('alert')).toContainText('이 엑셀 형식을 읽을 수 없어요');
 await expect(source).toHaveValue(/PRIVATE_SYNTHETIC_MERCHANT/);
 expect(bodies.some(body=>body.includes('PRIVATE_SYNTHETIC_MERCHANT'))).toBe(false);
 if(testInfo.config.metadata.compiled)await page.screenshot({path:`reports/compiled-file-${testInfo.project.name}.png`,fullPage:true});
});
