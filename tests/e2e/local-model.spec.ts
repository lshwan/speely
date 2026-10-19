import {test,expect} from '@playwright/test';

test('real browser model extracts on device, supports corrections and idempotent reimport',async({page})=>{
  test.skip(process.env.SPEELY_REAL_MODEL!=='1','Requires the real GGUF model; never replaced by a model stub.');
  test.setTimeout(300000);
  const raw='삼성카드 승인 9,000원 KRW 테스트식당 2026-09-08 12:30 일시불';
  const downloads:number[]=[];

  page.on('response',response=>{
    if(response.url().endsWith('/models/extractor.gguf')&&response.request().method()==='GET')
      downloads.push(response.status());
  });

  const requests:string[]=[];

  page.on('request',request=>{
    if(request.postData())requests.push(request.postData()!);
  });

  await page.goto('/');
  await page.getByLabel('이름',{exact:true}).fill('모델테스터');
  await page.getByLabel('이메일',{exact:true}).fill(`model-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
  await page.getByRole('button',{name:'내 가계부 만들기'}).click();
  await expect(page.getByRole('heading',{name:'우리의 소비 다이어리'})).toBeVisible();

  for(let attempt=0;attempt<2;attempt++){
    await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
    await page.getByRole('textbox',{name:'카드 사용 원문',exact:true}).fill(raw);
    await page.getByRole('button',{name:'이 기기에서 내역 읽기',exact:true}).click();
    await expect(page.locator('.drafts').or(page.getByRole('dialog').getByRole('alert'))).toBeVisible({timeout:240000});

    const diagnostics=await page.evaluate(async()=>{
      const module=await import('/app/model/local-model.ts' as string);
      return module.localModelDiagnostics;
    });

    await test.info().attach('local-runtime',{body:JSON.stringify(diagnostics),contentType:'application/json'});
    await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('heading',{name:'가져오기 전에 확인하세요'})).toBeVisible();
    await expect(page.locator('.draft')).toHaveCount(1);
    await expect(page.getByRole('textbox',{name:'가맹점',exact:true})).toHaveValue('테스트식당');
    await expect(page.getByRole('spinbutton',{name:'금액',exact:true})).toHaveValue('9000');
    await page.getByRole('button',{name:'확인한 내역 1건 등록',exact:true}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }

  expect(downloads).toContain(200);
  expect(downloads.every(status=>status===200||status===206)).toBe(true);
  expect(requests.some(body=>body.includes(raw))).toBe(false);
  await page.getByRole('button',{name:'소비 내역',exact:true}).click();
  await expect(page.locator('.transaction-detail strong')).toHaveCount(1);
  await expect(page.locator('.transaction-detail strong')).toHaveText('테스트식당');
});

test('real model refund extraction links to the original purchase and reduces the ledger exactly',async({page})=>{
  test.skip(process.env.SPEELY_REAL_MODEL!=='1','Requires actual device-side inference.');
  test.setTimeout(300000);
  await page.goto('/');
  await page.getByLabel('이름',{exact:true}).fill('환불모델테스터');
  await page.getByLabel('이메일',{exact:true}).fill(`refund-model-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
  await page.getByRole('button',{name:'내 가계부 만들기'}).click();
  await expect(page.getByRole('heading',{name:'우리의 소비 다이어리'})).toBeVisible();
  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
  await page.getByRole('button',{name:'직접 기록',exact:true}).click();
  await page.getByLabel('어디에서',{exact:true}).fill('테스트식당');
  await page.getByLabel('카드·결제 수단',{exact:true}).fill('삼성카드');
  await page.getByLabel('금액',{exact:true}).fill('10000');
  await page.getByLabel('날짜',{exact:true}).fill('2026-09-08');
  await page.getByRole('combobox',{name:'카테고리',exact:true}).selectOption('식비');
  await page.getByRole('button',{name:'기록 저장',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const me=await (await page.request.get('/api/me')).json();
  const endpoint=`/api/groups/${me.groups[0].id}/transactions`;
  const purchase=(await (await page.request.get(endpoint)).json())[0];
  const raw='삼성카드 부분취소 3,000원 KRW\n테스트식당 2026-09-09 10:00 일시불';
  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
  await page.getByRole('textbox',{name:'카드 사용 원문',exact:true}).fill(raw);
  await page.getByRole('button',{name:'이 기기에서 내역 읽기',exact:true}).click();
  await expect(page.locator('.drafts').or(page.getByRole('dialog').getByRole('alert'))).toBeVisible({timeout:240000});
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('combobox',{name:'거래 종류',exact:true})).toHaveValue('refund');
  await expect(page.getByRole('spinbutton',{name:'금액',exact:true})).toHaveValue('3000');
  await page.getByRole('combobox',{name:'원 결제 연결',exact:true}).selectOption(purchase.id);
  await page.getByRole('button',{name:'확인한 내역 1건 등록',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const transactions=await (await page.request.get(endpoint)).json();
  expect(transactions).toHaveLength(2);
  expect(transactions.find((row:{kind:string})=>row.kind==='refund')).toMatchObject({refundOf:purchase.id,amount:3000,category:'식비'});
  await page.getByRole('button',{name:'다이어리 꾸미기',exact:true}).click();
  await page.locator('.widget-total').getByRole('button',{name:'이번 달, 우리의 소비 편집',exact:true}).click();
  await page.locator('.inspector').getByRole('combobox',{name:'소비 기간',exact:true}).selectOption('all');
  await expect(page.locator('.big-money')).toHaveText('7,000원');
});

test('real model reads separate file sections and imports every reviewed transaction',async({page})=>{
  test.skip(process.env.SPEELY_REAL_MODEL!=='1','Requires actual browser GGUF inference, no model replacement.');
  test.setTimeout(420000);
  await page.goto('/');
  await page.getByLabel('이름',{exact:true}).fill('파일모델테스터');
  await page.getByLabel('이메일',{exact:true}).fill(`batch-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
  await page.getByRole('button',{name:'내 가계부 만들기'}).click();
  await expect(page.getByRole('heading',{name:'우리의 소비 다이어리'})).toBeVisible();
  const raw='삼성카드 승인 9,000원 KRW 테스트식당 2026-09-08 12:30 일시불\n\n삼성카드 승인 5,000원 KRW 다정카페 2026-09-08 10:20 일시불';

  const sent:string[]=[];

  page.on('request',request=>{
    if(request.postData())sent.push(request.postData()!);
  });

  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
  await page.locator('input[type=file]').setInputFiles({name:'synthetic-card-sections.txt',mimeType:'text/plain',buffer:Buffer.from(raw)});
  await expect(page.getByRole('textbox',{name:'카드 사용 원문',exact:true})).toHaveValue(raw);
  await page.getByRole('button',{name:'이 기기에서 내역 읽기',exact:true}).click();
  await expect(page.locator('.drafts').or(page.getByRole('dialog').getByRole('alert'))).toBeVisible({timeout:360000});
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.draft')).toHaveCount(2);
  await expect(page.getByRole('textbox',{name:'가맹점',exact:true}).nth(0)).toHaveValue('테스트식당');
  await expect(page.getByRole('spinbutton',{name:'금액',exact:true}).nth(0)).toHaveValue('9000');
  await expect(page.getByRole('textbox',{name:'가맹점',exact:true}).nth(1)).toHaveValue('다정카페');
  await expect(page.getByRole('spinbutton',{name:'금액',exact:true}).nth(1)).toHaveValue('5000');
  await expect(page.locator('.draft summary').nth(1)).toHaveText('원문 2/2묶음과 비교');
  await page.getByRole('button',{name:'확인한 내역 2건 등록',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const me=await (await page.request.get('/api/me')).json();
  const rows=await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json();
  expect(rows).toHaveLength(2);
  expect(rows.reduce((sum:number,row:{amount:number})=>sum+row.amount,0)).toBe(14000);
  expect(rows.every((row:{source:string})=>row.source==='file')).toBe(true);
  expect(sent.some(body=>body.includes(raw)||body.includes('sourceExcerpt'))).toBe(false);

  await page.reload();
  await page.getByRole('button',{name:'소비 내역',exact:true}).click();

  await expect(page.locator('.transaction-detail strong')).toHaveCount(2);
});
