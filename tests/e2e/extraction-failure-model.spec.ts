import {test,expect} from '@playwright/test';
import {tableRaw} from '../../experiments/corpus/extraction-table';
import {extractionInputs} from '../../domain/extraction/extraction-batch';
import {submitRegistration} from './helpers/registration';

test('actual browser model table failure exposes exact local section without partial persistence',async({page})=>{
  test.skip(process.env.SPEELY_REAL_MODEL!=='1','Requires actual GGUF inference; no model replacement');
  test.setTimeout(420000);

  await page.goto('/');
  await page.getByLabel('이름',{exact:true}).fill('실제 모델 실패 시험');

  await page.getByLabel('이메일',{exact:true}).fill(`failure-model-${crypto.randomUUID()}@example.test`);

  await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
  await submitRegistration(page);

  const bodies:string[]=[];
  let modelLoaded=false;

  page.on('request',r=>{
    if(r.postData())bodies.push(r.postData()!);
  });

  page.on('response',r=>{
    if(r.url().includes('/models/extractor.gguf')&&r.ok())modelLoaded=true;
  });

  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
  await page.getByLabel('카드 사용 원문').fill(tableRaw);
  await page.getByRole('button',{name:'이 기기에서 내역 읽기',exact:true}).click();
  const context=page.getByRole('region',{name:'읽지 못한 원문 확인'});
  await expect(context).toBeVisible({timeout:360000});

  const heading=await context.getByRole('heading').innerText();
  const position=heading.match(/(\d+)\/(\d+)/);

  expect(position).not.toBeNull();
  expect(Number(position![2])).toBe(extractionInputs(tableRaw).length);

  await context.getByText('읽지 못한 원문 보기',{exact:true}).click();
  expect(await context.locator('pre').textContent()).toBe(extractionInputs(tableRaw)[Number(position![1])-1]);

  await expect(page.getByLabel('카드 사용 원문')).toHaveValue(tableRaw);
  await expect(page.locator('.draft')).toHaveCount(0);

  const diagnostics=await page.evaluate(async()=>(await import('/app/model/local-model.ts' as string)).localModelDiagnostics);

  expect(diagnostics.chunks).toBeGreaterThan(0);
  expect(diagnostics.error).toBe('ExtractionSectionError');
  expect(modelLoaded).toBe(true);

  const me=await(await page.request.get('/api/me')).json();

  expect(await(await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json()).toEqual([]);
  expect(bodies).toEqual([]);

  await test.info().attach('actual-model-failure-evidence',{
    body:JSON.stringify({position,diagnostics,modelLoaded,transactions:0,requestBodies:0}),
    contentType:'application/json'
  });

  await page.screenshot({path:`reports/extraction-failure-model-${test.info().project.name}.png`});
});
