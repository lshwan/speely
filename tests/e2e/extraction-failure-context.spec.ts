import {test,expect,type Request} from '@playwright/test';
import {expectOnlyErasureMetadata} from './helpers/local-only-requests';
import {submitRegistration} from './helpers/registration';

for(const failure of ['empty','timeout'] as const)
  test(`${failure}: failed section stays local, renders as text, and clears when source changes`,async({page})=>{
    // Model double exercises actual batch error/UI/API boundary, not extraction quality.
    await page.route('**/app/model/local-model.ts',route=>route.fulfill({
      contentType:'application/javascript',
      body:`import {extractSections} from '/domain/extraction/extraction-batch.ts';import {presentModelError} from '/domain/model-errors.ts';export async function extractLocally(raw){let count=0;try{return await extractSections(raw,async()=>{if(++count===1)return [{amount:5000}];${failure==='timeout'?"throw new DOMException('The operation timed out','TimeoutError');":"return [];"}});}catch(error){throw presentModelError(error);}}`
    }));

    await page.goto('/');
    await page.getByLabel('이름',{exact:true}).fill('읽기 실패 시험');

    await page.getByLabel('이메일',{exact:true}).fill(`failed-source-${crypto.randomUUID()}@example.test`);

    await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
    await submitRegistration(page);

    const bodies:Request[]=[];

    page.on('request',r=>{
      if(r.postData())bodies.push(r);
    });

    await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
    const raw='첫 원문 5000원\n\n<img src=x onerror=alert(1)> 비공개 두 번째 원문';
    await page.getByLabel('카드 사용 원문').fill(raw);
    await page.getByRole('button',{name:'이 기기에서 내역 읽기',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('2/2번째');
    if(failure==='timeout')await expect(page.getByRole('alert')).toContainText('시간이 오래');
    const context=page.getByRole('region',{name:'읽지 못한 원문 확인'});

    await expect(context).toBeVisible();
    await context.getByText('읽지 못한 원문 보기',{exact:true}).click();

    await expect(context.locator('pre')).toHaveText(raw.split('\n\n')[1]);
    await expect(context.locator('img')).toHaveCount(0);

    await expect(page.locator('.draft')).toHaveCount(0);
    await expect(page.getByLabel('카드 사용 원문')).toHaveValue(raw);

    const me=await(await page.request.get('/api/me')).json();
    expect(await(await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json()).toEqual([]);
    expectOnlyErasureMetadata(bodies);
    await page.screenshot({path:`reports/extraction-failure-context-${failure}-${test.info().project.name}.png`});

    await page.getByLabel('카드 사용 원문').fill('수정한 원문');
    await expect(context).toHaveCount(0);
  });
