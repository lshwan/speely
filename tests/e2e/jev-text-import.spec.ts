import {test,expect} from '@playwright/test';
import {submitRegistration} from './helpers/registration';

test('failed Jev classification retains extracted rows and retry changes category only',async({page})=>{
  const draft={
    issuer:'합성카드',
    merchant:'합성택시',
    amount:9000,
    currency:'KRW',
    date:'2026-09-09',
    time:'12:30',
    kind:'purchase',
    installments:1,
    category:'카페',
    evidence:{issuer:null,merchant:null,amount:null,date:null,time:null,kind:null},
    issues:[],
    sourceExcerpt:'PRIVATE SOURCE',
    sectionIndex:1,
    sectionCount:1
  };

  await page.route('**/app/model/local-model.ts',route=>route.fulfill({
    contentType:'text/javascript',
    body:`export async function extractLocally(){return ${JSON.stringify([draft])}}`
  }));

  let calls=0;

  await page.route('**/api/categories/suggest',async route=>{
    expect(route.request().postDataJSON()).toEqual({merchants:['합성택시']});

    if(++calls===1)await route.fulfill({status:503,json:{error:'시험 Jev 연결 실패'}});
    else await route.fulfill({json:{model:'jev-1.13.0',categories:[{category:'교통',confidence:.99}]}});
  });

  await page.goto('/');
  await page.getByLabel('이름',{exact:true}).fill('Jev 재시도');
  await page.getByLabel('이메일',{exact:true}).fill(`jev-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
  await submitRegistration(page);

  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
  await expect(page.getByText('Jev 분류를 사용하면',{exact:false})).toBeVisible();

  await page.getByLabel('카드 사용 원문',{exact:true}).fill('PRIVATE SOURCE');
  await page.getByRole('button',{name:'이 기기에서 내역 읽기',exact:true}).click();

  await expect(page.getByRole('alert')).toHaveText('시험 Jev 연결 실패');

  const row=page.locator('.draft');
  await expect(row).toHaveCount(1);

  await expect(row.getByRole('combobox',{name:'카테고리',exact:true})).toHaveValue('기타');
  await page.getByRole('button',{name:'Jev로 분류 다시 제안',exact:true}).click();
  await expect(row.getByRole('combobox',{name:'카테고리',exact:true})).toHaveValue('교통');

  await expect(row.getByLabel('금액',{exact:true})).toHaveValue('9000');
  await expect(page.getByLabel('카드 사용 원문',{exact:true})).toHaveValue('PRIVATE SOURCE');

  const me=await(await page.request.get('/api/me')).json();
  expect(await(await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json()).toHaveLength(0);
  expect(calls).toBe(2);
});

test('cancelled preview classification preserves edits and permits a clean retry',async({page})=>{
  const draft={
    issuer:'합성카드',
    merchant:'합성택시',
    amount:9000,
    currency:'KRW',
    date:'2026-09-09',
    time:'12:30',
    kind:'purchase',
    installments:1,
    category:'기타',
    evidence:{issuer:null,merchant:null,amount:null,date:null,time:null,kind:null},
    issues:[],
    sourceExcerpt:'PRIVATE SOURCE',
    sectionIndex:1,
    sectionCount:1
  };

  await page.route('**/app/model/local-model.ts',route=>route.fulfill({
    contentType:'text/javascript',
    body:`export async function extractLocally(){return ${JSON.stringify([draft])}}`
  }));

  let release!:()=>void;
  const delayed=new Promise<void>(resolve=>{release=resolve;});
  let calls=0;

  await page.route('**/api/categories/suggest',async route=>{
    if(++calls===1)await delayed;
    await route.fulfill({json:{model:'jev-1.13.0',categories:[{category:'교통',confidence:.99}]}}).catch(()=>{});
  });

  await page.goto('/');
  await page.getByLabel('이름',{exact:true}).fill('분류 중지 시험');
  await page.getByLabel('이메일',{exact:true}).fill(`jev-stop-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
  await submitRegistration(page);

  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();

  await page.getByLabel('카드 사용 원문',{exact:true}).fill('PRIVATE SOURCE');
  await page.getByLabel('읽은 뒤 Jev로 분류 제안 받기',{exact:true}).uncheck();

  await page.getByRole('button',{name:'이 기기에서 내역 읽기',exact:true}).click();

  const row=page.locator('.draft');
  await expect(row).toHaveCount(1);

  await row.getByLabel('금액',{exact:true}).fill('9100');
  await row.getByLabel('카테고리',{exact:true}).selectOption('쇼핑');

  await page.getByRole('button',{name:'Jev로 분류 다시 제안',exact:true}).click();

  try{
    await expect.poll(()=>calls).toBe(1);
    await expect(row.getByLabel('금액',{exact:true})).toBeDisabled();
    await expect(page.getByRole('button',{name:'가져오기 닫기',exact:true})).toBeDisabled();
    const stop=page.getByRole('button',{name:'분류 제안 중지',exact:true});
    await expect(stop).toBeVisible({timeout:3000});

    await row.getByLabel('금액',{exact:true}).scrollIntoViewIfNeeded();
    await expect(stop).toBeInViewport();

    await page.screenshot({path:`reports/jev-preview-cancel-${test.info().project.name}.png`});
    await stop.click();

    await expect(page.getByRole('alert')).toContainText('중지');
  }finally{
    release();
  }

  await expect(row.getByLabel('금액',{exact:true})).toBeEnabled();

  await expect(row.getByLabel('금액',{exact:true})).toHaveValue('9100');
  await expect(row.getByLabel('카테고리',{exact:true})).toHaveValue('쇼핑');

  await page.getByRole('button',{name:'Jev로 분류 다시 제안',exact:true}).click();

  await expect(row.getByLabel('카테고리',{exact:true})).toHaveValue('교통');
  await expect(row.getByLabel('금액',{exact:true})).toHaveValue('9100');

  await expect(page.getByRole('button',{name:'분류 제안 중지',exact:true})).toHaveCount(0);
  await expect(page.getByRole('status').filter({hasText:'Jev 분류 제안 중'})).toHaveCount(0);

  const me=await(await page.request.get('/api/me')).json();
  expect(await(await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json()).toHaveLength(0);
  expect(calls).toBe(2);
});
