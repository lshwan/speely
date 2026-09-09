import {test,expect} from '@playwright/test';
const origin='http://127.0.0.1:4173',password='test-password-123!';

test('deletes from settings, removes local drafts and leaves the family ledger accessible',async({page,browser})=>{
 const email=`delete-${crypto.randomUUID()}@example.test`;
 const registered=await page.request.post('/api/auth/register',{headers:{origin},data:{name:'탈퇴 시험',email,password}});
 expect(registered.status()).toBe(200);const a=await registered.json();
 const me=await (await page.request.get('/api/me')).json(),group=me.groups[0].id;
 const family=await browser.newContext();try{
  const b=await (await family.request.post(`${origin}/api/auth/register`,{headers:{origin},data:{name:'남은 가족',email:`family-${crypto.randomUUID()}@example.test`,password}})).json();
  const invite=await (await page.request.post(`/api/groups/${group}/invites`,{headers:{origin,'x-csrf-token':a.csrf}})).json();
  expect((await family.request.post(`${origin}/api/invites/join`,{headers:{origin,'x-csrf-token':b.csrf},data:{token:invite.token}})).status()).toBe(200);
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'우리의 소비 다이어리'})).toBeVisible();
  await page.evaluate(async({owner,group})=>{const m=await import('/src/import-drafts.ts' as string);await m.saveImportDraft(owner,group,0,{raw:'합성 카드 원문',source:'paste',drafts:[]});},{owner:a.user.id,group});
  await page.getByRole('button',{name:/^설정( 열기)?$/}).filter({visible:true}).click();
  const panel=page.getByRole('region',{name:'계정 탈퇴'});
  await panel.getByRole('button',{name:'탈퇴 전 삭제 내용 확인'}).click();
  await panel.getByLabel('나의 가계부의 다음 관리자').selectOption(b.user.id);
  await panel.getByLabel('탈퇴 확인 비밀번호').fill(password);
  await panel.getByRole('checkbox').check();
  await panel.screenshot({path:`reports/account-deletion-confirm-${test.info().project.name}.png`});
  await panel.getByRole('button',{name:'계정과 데이터 삭제',exact:true}).click();
  await expect(page.getByRole('heading',{name:'우리의 첫 페이지'})).toBeVisible();
  expect((await page.request.get('/api/me')).status()).toBe(401);
  const remaining=await (await family.request.get(`${origin}/api/me`)).json();
  expect(remaining.groups.find((g:any)=>g.id===group).ownerId).toBe(b.user.id);
  const cleaned=await page.evaluate(async({owner,group})=>{const m=await import('/src/import-drafts.ts' as string);return (await m.loadImportDraft(owner,group)).payload===null&&localStorage.getItem('speely-account-erasure-owner')===null;},{owner:a.user.id,group});
  expect(cleaned).toBe(true);
  await page.screenshot({path:`reports/account-deletion-${test.info().project.name}.png`,fullPage:true});
 }finally{await family.close();}
});

test('erases only the selected owner across all five stores and rejects stale and fresh writes',async({page})=>{
 await page.goto('/');
 const result=await page.evaluate(async()=>{
  const cleanup=await import('/src/deleted-account-storage.ts' as string);
  const imports=await import('/src/import-drafts.ts' as string),manual=await import('/src/manual-drafts.ts' as string),design=await import('/src/design-drafts.ts' as string);
  const outbox=await import('/src/import-outbox.ts' as string),saves=await import('/src/design-save-queue.ts' as string),templates=await import('/shared/templates.ts' as string);
  const owner=crypto.randomUUID(),other=crypto.randomUUID(),group=crypto.randomUUID();
  const draft={raw:'합성 원문',source:'paste',drafts:[]};
  const manualDraft={clientId:crypto.randomUUID(),merchant:'합성',issuer:'시험',amount:'3000',date:'2026-09-09',time:'12:00',installments:'1',kind:'purchase',category:'카페',groupCategoryId:null,refundOf:null,payerId:null,consumerId:null};
  const designDraft={id:crypto.randomUUID(),revision:0,document:templates.template('paper')};
  const transaction={clientId:crypto.randomUUID(),merchant:'합성',issuer:'시험',amount:3000,date:'2026-09-09',time:'12:00',installments:1,kind:'purchase',category:'카페',currency:'KRW',classification:'suggested',source:'manual',sourceKey:null,refundOf:null};
  const request=(id:string)=>({id:crypto.randomUUID(),ownerId:id,groupId:group,revision:0,createdAt:Date.now(),payload:{transactions:[transaction],resolutions:[],captureId:null}});
  for(const id of [owner,other]){
   await imports.saveImportDraft(id,group,0,draft);await manual.saveManualDraft(id,group,0,manualDraft);await design.saveDesignDraft(id,group,0,designDraft);
   await outbox.savePendingImport(request(id));await saves.savePendingDesign({...request(id),payload:designDraft});
  }
  await cleanup.deleteLocalAccountStorage(owner);await cleanup.deleteLocalAccountStorage(owner);
  const blocked=[];
  for(const write of [()=>imports.saveImportDraft(owner,group,0,draft),()=>manual.saveManualDraft(owner,group,1,manualDraft),()=>design.saveDesignDraft(owner,group,0,designDraft),()=>outbox.savePendingImport(request(owner)),()=>saves.savePendingDesign({...request(owner),payload:designDraft})]){
   try{await write();blocked.push(false);}catch{blocked.push(true);}
  }
  const empty=(await imports.loadImportDraft(owner,group)).payload===null&&(await manual.loadManualDraft(owner,group)).payload===null&&(await design.loadDesignDraft(owner,group)).payload===null&&(await outbox.listPendingImports(owner,group)).length===0&&(await saves.loadDesignSaves(owner,group)).length===0;
  const preserved=(await imports.loadImportDraft(other,group)).payload.raw===draft.raw&&(await manual.loadManualDraft(other,group)).payload.merchant===manualDraft.merchant&&(await design.loadDesignDraft(other,group)).payload.id===designDraft.id&&(await outbox.listPendingImports(other,group)).length===1&&(await saves.loadDesignSaves(other,group)).length===1;
  return {blocked,empty,preserved};
 });
 expect(result).toEqual({blocked:[true,true,true,true,true],empty:true,preserved:true});
});

test('resumes pending device erasure after reload before allowing another login',async({page})=>{
 await page.goto('/');
 const scope=await page.evaluate(async()=>{
  const owner=crypto.randomUUID(),group=crypto.randomUUID(),m=await import('/src/import-drafts.ts' as string);
  await m.saveImportDraft(owner,group,0,{raw:'중단된 삭제의 합성 초안',source:'paste',drafts:[]});
  localStorage.setItem('speely-account-erasure-owner',owner);return {owner,group};
 });
 await page.reload();
 await expect(page.getByRole('heading',{name:'우리의 첫 페이지'})).toBeVisible();
 expect(await page.evaluate(async({owner,group})=>{
  const m=await import('/src/import-drafts.ts' as string);
  return (await m.loadImportDraft(owner,group)).payload===null&&localStorage.getItem('speely-account-erasure-owner')===null;
 },scope)).toBe(true);
});
