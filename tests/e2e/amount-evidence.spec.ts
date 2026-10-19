import {test,expect} from '@playwright/test';
import {submitRegistration} from './helpers/registration';

for(const evidence of ['12.50원','12'])
  test(`decimal fragment cannot be saved until corrected (evidence=${evidence})`,async({page})=>{
    // Deliberately wrong model output; actual source validator, review UI and API.
    await page.route('**/app/model/local-model.ts',route=>route.fulfill({
      contentType:'application/javascript',
      body:`import {prepareExtractionReview} from '/domain/extraction/extraction.ts';export async function extractLocally(raw){const row={issuer:'삼성카드',merchant:'카페',amount:12,currency:'KRW',date:'2026-09-08',time:'12:00',kind:'purchase',installments:1,category:'카페',evidence:{issuer:'삼성카드',merchant:'카페',amount:${JSON.stringify(evidence)},date:'2026-09-08',time:'12:00',kind:'승인'}};return [{...prepareExtractionReview(row,raw),sourceExcerpt:raw,sectionIndex:1,sectionCount:1}];}`
    }));

    await page.goto('/');
    await page.getByLabel('이름',{exact:true}).fill('금액 확인 시험');
    await page.getByLabel('이메일',{exact:true}).fill(`amount-evidence-${crypto.randomUUID()}@example.test`);
    await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
    await submitRegistration(page);

    await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
    await page.getByLabel('카드 사용 원문').fill('삼성카드 승인 12.50원 카페 2026-09-08 12:00');
    await page.getByRole('button',{name:'이 기기에서 내역 읽기',exact:true}).click();

    const amount=page.getByRole('spinbutton',{name:'금액',exact:true});
    await expect(amount).toHaveValue('');

    let writes=0;

    page.on('request',r=>{
      if(r.method()==='POST'&&r.url().endsWith('/transactions'))writes++;
    });

    await page.getByRole('button',{name:'확인한 내역 1건 등록',exact:true}).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('금액');
    expect(writes).toBe(0);

    const me=await(await page.request.get('/api/me')).json();
    const endpoint=`/api/groups/${me.groups[0].id}/transactions`;
    expect(await(await page.request.get(endpoint)).json()).toEqual([]);

    await amount.fill('1250');
    await page.getByRole('button',{name:'확인한 내역 1건 등록',exact:true}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.reload();

    const rows=await(await page.request.get(endpoint)).json();
    expect(rows).toHaveLength(1);
    expect(rows[0].amount).toBe(1250);
    expect(writes).toBe(1);
  });
