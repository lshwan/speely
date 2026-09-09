// Adversarial service tests use model doubles. Real-model quality is evaluated separately.
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {Store} from '../server/store';
import {AiService} from '../server/ai';
import {template} from '../shared/templates';
import {seoulDate} from '../shared/ledger';
let store:Store; let a:string;let b:string;let outsider:string;let group:string;
const query={period:'all',from:null,to:null,recorder:'me',category:null,merchant:null};
const plan={answerable:true,clarification:'',title:'나의 소비',query,kind:'total'};
beforeEach(()=>{
  store=new Store();[a,b,outsider]=[randomUUID(),randomUUID(),randomUUID()];
  for(const id of [a,b,outsider])store.db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(id,id+'@example.test',id===a?'승환':'가족','unused');
  group=store.createGroup(a,'가족').id;store.join(b,store.invite(a,group).token);
});
afterEach(()=>store.close());
it('authorizes before invoking AI and rejects invented recorder aliases',async()=>{
  const generate=vi.fn().mockResolvedValue({...plan,query:{...query,recorder:'stranger'}});
  const ai=new AiService(store,{generate});
  await expect(ai.chat(outsider,group,'모든 소비')).rejects.toThrow();expect(generate).not.toHaveBeenCalled();
  await expect(ai.chat(a,group,'모든 소비')).rejects.toThrow('누구의 소비');
});
it('computes totals from authorized records and never sends the ledger to the planner',async()=>{
  const row={clientId:randomUUID(),merchant:'비공개가맹점',issuer:'삼성',amount:9000,currency:'KRW',date:seoulDate(new Date()),time:'12:00',kind:'purchase',installments:1,category:'식비',classification:'confirmed',source:'manual',sourceKey:null,refundOf:null};
  store.import(a,group,[row]);store.import(b,group,[{...row,clientId:randomUUID(),amount:50000}]);
  const generate=vi.fn().mockResolvedValue(plan);const ai=new AiService(store,{generate});
  const result=await ai.chat(a,group,'내 소비만');
  expect(result.text).toContain('9,000원');expect(result.text).not.toContain('50,000');
  expect(JSON.stringify(generate.mock.calls)).not.toContain('비공개가맹점');
});
it('revokes access when membership changes during inference',async()=>{
  const ai=new AiService(store,{generate:async()=>{store.leave(b,group);return plan;}});
  await expect(ai.chat(b,group,'내 소비')).rejects.toThrow('가계부를 찾을');
});
it('limits daily model requests persistently across service instances',async()=>{
  const generate=vi.fn().mockResolvedValue(plan);const ai=new AiService(store,{generate});
  await ai.chat(a,group,'합계');
  store.db.prepare('UPDATE ai_usage SET requests=20 WHERE user_id=?').run(a);
  await expect(new AiService(store,{generate}).chat(a,group,'합계')).rejects.toThrow('한도');
  expect(generate).toHaveBeenCalledTimes(1);
});
it('rejects executable widgets and references to outside members in submitted designs',async()=>{
  const doc=template('paper');const generate=vi.fn().mockResolvedValue({title:'악성',theme:'paper',font:'sans',widgets:[{kind:'html',content:'<script>alert(1)</script>'}]});
  const ai=new AiService(store,{generate});
  doc.widgets[0].query.ownerId=outsider;
  await expect(ai.design(a,group,'변경',doc)).rejects.toThrow();expect(generate).not.toHaveBeenCalled();
  doc.widgets[0].query.ownerId=null;
  await expect(ai.design(a,group,'변경',doc)).rejects.toThrow();
  expect(store.dashboards(a,group)).toHaveLength(0);
});
it('applies a theme edit without regenerating IDs or changing unrequested widgets',async()=>{
  const doc=template('paper');const ai=new AiService(store,{generate:async()=>({actions:[{op:'setTheme',index:null,value:'peach',widget:null}]})});
  const result=await ai.design(a,group,'복숭아 테마',doc);
  expect(result.document.theme).toBe('peach');expect(result.document.widgets).toEqual(doc.widgets);
  expect(store.dashboards(a,group)).toHaveLength(0);
});
it('uses distinct spender filters and reports unknown people without exposing the ledger to the model',async()=>{
  const row={clientId:randomUUID(),merchant:'다른사람이사용',issuer:'삼성',amount:9000,currency:'KRW',date:seoulDate(new Date()),time:'12:00',kind:'purchase',installments:1,category:'식비',classification:'confirmed',source:'paste',sourceKey:null,refundOf:null,payerId:a,consumerId:b};
  const purchase=store.import(a,group,[row])[0].transaction;
  store.import(a,group,[{...row,clientId:randomUUID(),kind:'refund',amount:1000,refundOf:purchase.id}]);
  store.import(a,group,[{...row,clientId:randomUUID(),amount:3000,consumerId:null}]);
  const alias='member'+store.members(a,group).findIndex(member=>member.id===b);
  const generate=vi.fn().mockResolvedValue({...plan,query:{...query,recorder:'all',cardHolder:'all',spender:alias}});
  const ai=new AiService(store,{generate});const result=await ai.chat(a,group,'가족이 쓴 돈');
  expect(result.summary?.total).toBe(8000);expect(result.query?.consumerId).toBe(b);expect(result.text).toContain('소비자 미확인 1건');
  expect(JSON.stringify(generate.mock.calls)).not.toContain('다른사람이사용');
  generate.mockResolvedValue({...plan,query:{...query,spender:'outsider'}});
  await expect(ai.chat(a,group,'다른 사람')).rejects.toThrow();
});
it('bounds generated aliases to the current household and prevents null replacement widgets in generation schema',async()=>{
  store.addGroupCategory(a,group,{name:'간식',baseCategory:'식비'});
  const foreign=store.createGroup(outsider,'외부').id;store.addGroupCategory(outsider,foreign,{name:'비밀 분류',baseCategory:'쇼핑'});
  const generate=vi.fn().mockResolvedValue(plan),ai=new AiService(store,{generate});
  await ai.chat(a,group,'전체');
  const chat=generate.mock.calls[0][0] as any;
  expect(chat.properties.query.properties.recorder.enum).toEqual(expect.arrayContaining(['all','me','member0','member1']));
  expect(chat.properties.query.properties.groupCategory.anyOf).toEqual([{type:'string',enum:['group0']},{type:'null'}]);
  expect(JSON.stringify(generate.mock.calls)).not.toContain('비밀 분류');
  generate.mockResolvedValue({actions:[{op:'setTheme',index:null,value:'peach',widget:null}]});
  await ai.design(a,group,'복숭아',template('paper'));
  const design=generate.mock.calls[1][0] as any;
  const variants=design.properties.actions.items.oneOf;
  const replacement=variants.find((v:any)=>v.properties.op.const==='replaceWidget');
  expect(replacement.properties.widget.type).toBe('object');
  expect(replacement.properties.index.type).toBe('integer');
  expect(replacement.properties.widget.properties.query.properties.groupCategory.anyOf[0].enum).toEqual(['group0']);
});
