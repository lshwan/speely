import {test,expect} from '@playwright/test';
import {submitRegistration} from './helpers/registration';

test('real web model releases a load invalidated by logout and can initialize again',async({page})=>{
  test.skip(process.env.SPEELY_REAL_MODEL!=='1','Requires actual GGUF and WASM workers, never a model double.');
  test.setTimeout(420000);

  let created=0,
    closed=0;

  page.on('worker',worker=>{
    created++;
    worker.on('close',()=>closed++);
  });

  await page.goto('/');
  await page.getByLabel('이름',{exact:true}).fill('모델 수명 시험');
  await page.getByLabel('이메일',{exact:true}).fill(`lifecycle-${crypto.randomUUID()}@example.test`);

  await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
  await submitRegistration(page);

  const first=await page.evaluate(async()=>{
    const model=await import('/app/model/local-model.ts' as string);

    let released=false,
      release:Promise<void>|undefined,
      lateProgress=0;

    let outcome='resolved';

    try{
      await model.suggestTableColumns(['가맹점','이용금액','이용일'],(message:string)=>{
        if(released){
          lateProgress++;
          return;
        }

        // Real download progress means ensureEngine already owns an in-flight Wllama instance.
        if(message.startsWith('기기용 모델 내려받는 중')){
          released=true;
          release=model.releaseLocalModels();
        }
      });
    }catch(error){
      outcome=error instanceof Error?error.message:String(error);
    }

    await release;
    return {released,outcome,lateProgress,diagnostics:{...model.tableMappingDiagnostics}};
  });

  expect(first.released).toBe(true);
  expect(first.outcome).toContain('취소');
  expect(first.lateProgress).toBe(0);

  expect(first.diagnostics.completed).toBe(false);
  expect(first.diagnostics.chunks).toBe(0);

  expect(created).toBeGreaterThan(0);
  await expect.poll(()=>closed).toBe(created);

  const cancelledWorkers={created,closed};

  const retry=await page.evaluate(async()=>{
    const model=await import('/app/model/local-model.ts' as string);
    const categories=await model.suggestTableColumns(['가맹점','이용금액','이용일']);

    const diagnostics={...model.tableMappingDiagnostics};
    await model.releaseLocalModels();
    return {categories,diagnostics};
  });

  expect(retry.categories).toEqual({merchantColumn:1,amountColumn:2,dateColumn:3});
  expect(retry.diagnostics.completed).toBe(true);
  expect(retry.diagnostics.chunks).toBeGreaterThan(0);

  expect(created).toBeGreaterThan(cancelledWorkers.created);
  await expect.poll(()=>closed).toBe(created);

  await test.info().attach('actual-wasm-lifecycle',{
    body:JSON.stringify({
      first,
      cancelledWorkers,
      retry,
      finalWorkers:{created,closed},
      scope:'Actual WASM initialization/release/retry through application module; release invoked directly at real download progress, not an end-to-end logout button or memory measurement.'
    }),
    contentType:'application/json'
  });
});
