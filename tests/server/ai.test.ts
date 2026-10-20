// Adversarial service tests use model and Jev doubles. Real-model quality is evaluated separately.
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {Store} from '../../server/store';
import {AiService} from '../../server/model/ai';
import {template} from '../../domain/templates';
import {seoulDate} from '../../domain/ledger';
import {JevClient,jevAccountDailyRequestLimit} from '../../server/model/jev-client';
import {chatClarification} from '../../domain/jev-chat';
import {chatJevDouble,type SentJevRequest} from './jev-double';

let store:Store;

let a:string;

let b:string;

let outsider:string;

let group:string;


beforeEach(()=>{
  store=new Store();
  [a,b,outsider]=[randomUUID(),randomUUID(),randomUUID()];

  for(const id of [a,b,outsider])
    store.db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(id,id+'@example.test',id===a?'승환':'가족','unused');

  group=store.createGroup(a,'가족').id;
  store.join(b,store.invite(a,group).token);
});

afterEach(()=>{
  store.close();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function chatAi(request:typeof fetch){
  vi.stubEnv('TYPESAFE_API_KEY','test-secret-never-in-client');
  return new AiService(store,undefined,new JevClient(store,request));
}

function sentRequests(request:ReturnType<typeof chatJevDouble>):SentJevRequest[]{
  return request.mock.calls.map(([,init])=>{
    if(typeof init?.body!=='string')throw new Error('Jev request body must be a JSON string');
    return JSON.parse(init.body);
  });
}

it('authorizes before asking Jev and refuses a person it was not offered',async()=>{
  const request=chatJevDouble({person:'stranger'});
  const ai=chatAi(request);

  await expect(ai.chat(outsider,group,'모든 소비')).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();

  await expect(ai.chat(a,group,'모든 소비')).rejects.toThrow('Jev 조회를 완료하지');
  expect(Object.keys(sentRequests(request)[0].questions.person.criteria??{})).toEqual(['all','me']);
});

it('computes totals from authorized records and never sends the ledger to Jev',async()=>{
  const row={
    clientId:randomUUID(),
    merchant:'비공개가맹점',
    issuer:'삼성',
    amount:9000,
    currency:'KRW',
    date:seoulDate(new Date()),
    time:'12:00',
    kind:'purchase',
    installments:1,
    category:'식비',
    classification:'confirmed',
    source:'manual',
    sourceKey:null,
    refundOf:null
  };

  store.import(a,group,[row]);
  store.import(b,group,[{...row,clientId:randomUUID(),amount:50000}]);

  const request=chatJevDouble({person:'me',role:'recorder'});
  const result=await chatAi(request).chat(a,group,'내 소비만 010-1234-5678');

  expect(result.text).toContain('9,000원');
  expect(result.text).not.toContain('50,000');
  expect(result.widget?.title).toBe('전체 기간 소비 합계');

  const sent=JSON.stringify(sentRequests(request));
  expect(sent).not.toContain('비공개가맹점');
  expect(sent).not.toContain('010-1234-5678');
  expect(sent).not.toContain('가족');
});

it('answers unclear requests with the fixed clarification',async()=>{
  expect(await chatAi(chatJevDouble({answerable:.1})).chat(a,group,'다음 달 얼마 쓸까')).toEqual({text:chatClarification});
});

it('revokes access when membership changes during the Jev request',async()=>{
  const request=chatJevDouble({},()=>store.leave(b,group));
  await expect(chatAi(request).chat(b,group,'내 소비')).rejects.toThrow('가계부를 찾을');
});

it('counts chat against the Jev daily limit persistently across service instances',async()=>{
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(new Date('2026-09-08T16:00:00Z'));
  const request=chatJevDouble();

  await chatAi(request).chat(a,group,'합계');
  store.db.prepare('UPDATE category_usage SET requests=? WHERE user_id=?').run(jevAccountDailyRequestLimit,a);
  await expect(chatAi(request).chat(a,group,'합계')).rejects.toThrow('한도');
  expect(request).toHaveBeenCalledTimes(1);
});

it('rejects executable widgets and references to outside members in submitted designs',async()=>{
  const doc=template('paper');
  const generate=vi.fn().mockResolvedValue({title:'악성',theme:'paper',font:'sans',widgets:[{kind:'html',content:'<script>alert(1)</script>'}]});

  const ai=new AiService(store,{generate});
  doc.widgets[0].query.ownerId=outsider;

  await expect(ai.design(a,group,'변경',doc)).rejects.toThrow();
  expect(generate).not.toHaveBeenCalled();

  doc.widgets[0].query.ownerId=null;
  await expect(ai.design(a,group,'변경',doc)).rejects.toThrow();
  expect(store.dashboards(a,group)).toHaveLength(0);
});

it('applies a theme edit without regenerating IDs or changing unrequested widgets',async()=>{
  const doc=template('paper');
  const ai=new AiService(store,{generate:async()=>({actions:[{op:'setTheme',index:null,value:'peach',widget:null}]})});

  const result=await ai.design(a,group,'복숭아 테마',doc);

  expect(result.document.theme).toBe('peach');
  expect(result.document.widgets).toEqual(doc.widgets);

  expect(store.dashboards(a,group)).toHaveLength(0);
});

it('uses distinct spender filters and reports unknown people without exposing the ledger to the model',async()=>{
  const row={
    clientId:randomUUID(),
    merchant:'다른사람이사용',
    issuer:'삼성',
    amount:9000,
    currency:'KRW',
    date:seoulDate(new Date()),
    time:'12:00',
    kind:'purchase',
    installments:1,
    category:'식비',
    classification:'confirmed',
    source:'paste',
    sourceKey:null,
    refundOf:null,
    payerId:a,
    consumerId:b
  };

  const purchase=store.import(a,group,[row])[0].transaction;
  store.import(a,group,[{...row,clientId:randomUUID(),kind:'refund',amount:1000,refundOf:purchase.id}]);
  store.import(a,group,[{...row,clientId:randomUUID(),amount:3000,consumerId:null}]);
  const alias='member'+store.members(a,group).findIndex(member=>member.id===b);
  const request=chatJevDouble({person:alias});
  const result=await chatAi(request).chat(a,group,'가족이 쓴 돈');

  expect(result.summary?.total).toBe(8000);
  expect(result.query?.consumerId).toBe(b);
  expect(result.text).toContain('소비자 미확인 1건');

  expect(JSON.stringify(sentRequests(request))).not.toContain('다른사람이사용');
  await expect(chatAi(chatJevDouble({person:'outsider'})).chat(a,group,'다른 사람')).rejects.toThrow();
});

it('offers Jev only the household names typed in the request and prevents null replacement widgets in generation schema',async()=>{
  store.addGroupCategory(a,group,{name:'간식',baseCategory:'식비'});

  const foreign=store.createGroup(outsider,'외부').id;
  store.addGroupCategory(outsider,foreign,{name:'비밀 분류',baseCategory:'쇼핑'});

  const generate=vi.fn().mockResolvedValue({actions:[{op:'setTheme',index:null,value:'peach',widget:null}]});
  const request=chatJevDouble();
  vi.stubEnv('TYPESAFE_API_KEY','test-secret-never-in-client');
  const ai=new AiService(store,{generate},new JevClient(store,request));

  await ai.chat(a,group,'전체');
  await ai.chat(a,group,'가족 간식');
  const [untyped,typed]=sentRequests(request);
  expect(Object.keys(untyped.questions.person.criteria??{})).toEqual(['all','me']);
  expect(untyped.questions.groupCategory).toBeUndefined();
  expect(Object.keys(typed.questions.person.criteria??{})).toEqual(['all','me','member'+store.members(a,group).findIndex(member=>member.id===b)]);
  expect(Object.keys(typed.questions.groupCategory.criteria??{})).toEqual(['group0','none']);
  expect(JSON.stringify(sentRequests(request))).not.toContain('비밀 분류');
  expect(JSON.stringify(untyped)).not.toContain('승환');

  await ai.design(a,group,'복숭아',template('paper'));
  const design=generate.mock.calls[0][0] as any;
  const variants=design.properties.actions.items.oneOf;
  const replacement=variants.find((v:any)=>v.properties.op.const==='replaceWidget');
  expect(replacement.properties.widget.type).toBe('object');
  expect(replacement.properties.index.type).toBe('integer');
  expect(replacement.properties.widget.properties.query.properties.groupCategory.anyOf[0].enum).toEqual(['group0']);
});

function notePlan(){
  return {actions:[{
    op:'appendWidget',
    index:null,
    value:null,
    widget:{
      kind:'note',
      title:'모델이 바꾼 제목',
      content:'모델이 바꾼 내용',
      width:'half',
      color:'#FFF2CC',
      rotation:3,
      budget:null,
      query:{period:'this-month',from:null,to:null,recorder:'all',category:null,merchant:null}
    }
  }]};
}

it('copies explicitly requested note text through a bounded second inference and counts both calls',async()=>{
  const generate=vi.fn().mockResolvedValueOnce(notePlan()).mockResolvedValueOnce({title:'작은 약속',content:'집밥 두 번'});

  const ai=new AiService(store,{generate});
  const doc=template('paper');

  const result=await ai.design(a,group,'제목 작은 약속, 내용 집밥 두 번 메모를 추가해',doc);
  expect(result.document.widgets.slice(0,5)).toEqual(doc.widgets);
  expect(result.document.widgets.at(-1)).toMatchObject({title:'작은 약속',content:'집밥 두 번',rotation:3});
  expect(generate.mock.calls[1][3]).toEqual({grammarMode:'standard',timeoutMs:15000});
  expect(store.db.prepare('SELECT requests FROM ai_usage WHERE user_id=?').get(a)?.requests).toBe(2);
  expect(store.dashboards(a,group)).toHaveLength(0);
});

it('rejects ungrounded copied text and rechecks membership after the second inference',async()=>{
  const generate=vi.fn().mockResolvedValueOnce(notePlan()).mockResolvedValueOnce({title:'요청에 없는 말',content:''});
  await expect(new AiService(store,{generate}).design(a,group,'메모 추가',template('paper'))).rejects.toThrow('요청 문구');

  generate.mockReset().mockResolvedValueOnce(notePlan()).mockImplementationOnce(async()=>{
    store.leave(b,group);
    return {title:'휴식',content:''};
  });

  await expect(new AiService(store,{generate}).design(b,group,'제목 휴식 메모 추가',template('paper'))).rejects.toThrow('가계부를 찾을');
  expect(store.dashboards(a,group)).toHaveLength(0);
});

it('does not exceed the model allowance with a note copy follow-up',async()=>{
  const generate=vi.fn().mockResolvedValue(notePlan());
  const ai=new AiService(store,{generate});

  store.db.prepare('INSERT INTO ai_usage VALUES(?,?,?)').run(a,seoulDate(new Date()),19);
  await expect(ai.design(a,group,'메모 추가',template('paper'))).rejects.toThrow('한도');
  expect(generate).toHaveBeenCalledTimes(1);
  expect(store.db.prepare('SELECT requests FROM ai_usage WHERE user_id=?').get(a)?.requests).toBe(20);
});

it('changes only named style properties while preserving data filters, text and widget identity',async()=>{
  const doc=template('paper');

  doc.widgets[1].query={
    period:'custom',
    from:'2026-08-01',
    to:'2026-08-31',
    ownerId:a,
    consumerId:b,
    category:'식비',
    merchant:'식당'
  };

  const generate=vi.fn().mockResolvedValue({actions:[
    {op:'setWidgetColor',index:1,value:'#E8DFF5',widget:null},
    {op:'setWidgetRotation',index:1,value:'-3',widget:null},
    {op:'setWidgetWidth',index:1,value:'full',widget:null}
  ]});

  const result=await new AiService(store,{generate}).design(a,group,'메모 색과 기울기, 크기만 변경',doc);

  const expected=structuredClone(doc);
  Object.assign(expected.widgets[1],{color:'#E8DFF5',rotation:-3,width:'full'});

  expect(result.document).toEqual(expected);
  expect(generate).toHaveBeenCalledTimes(1);

  expect(store.dashboards(a,group)).toHaveLength(0);
});

it('rejects out-of-range style targets and invalid style values without saving',async()=>{
  for(const [op,index,value] of [
    ['setWidgetColor',22,'#ffffff'],
    ['setWidgetColor',1,'url(evil)'],
    ['setWidgetRotation',1,'NaN'],
    ['setWidgetRotation',1,'9'],
    ['setWidgetRotation',1,''],
    ['setWidgetWidth',1,'huge']
  ] as const){
    const ai=new AiService(store,{generate:async()=>({actions:[{op,index,value,widget:null}]})});
    await expect(ai.design(a,group,'꾸미기',template('paper'))).rejects.toThrow();
  }

  expect(store.dashboards(a,group)).toHaveLength(0);
});

it('changes query filters without recreating the widget appearance or contents',async()=>{
  const category=store.addGroupCategory(a,group,{name:'간식',baseCategory:'식비'});

  const doc=template('paper');
  doc.widgets[0].color='#E8DFF5';
  doc.widgets[0].rotation=-3;

  const query={
    period:'this-month',
    from:null,
    to:null,
    recorder:'all',
    cardHolder:'me',
    spender:'all',
    category:'식비',
    groupCategory:'group0',
    merchant:null
  };

  const generate=vi.fn().mockResolvedValue({actions:[{op:'setWidgetQuery',index:0,value:null,widget:null,query}]});
  const result=await new AiService(store,{generate}).design(a,group,'내 카드 간식 조회',doc);

  const expected=structuredClone(doc);

  expected.widgets[0].query={
    period:'this-month',
    ownerId:null,
    payerId:a,
    consumerId:null,
    category:'식비',
    groupCategoryId:category.id,
    merchant:null
  };

  expect(result.document).toEqual(expected);
  expect(generate).toHaveBeenCalledTimes(1);

  expect(store.dashboards(a,group)).toHaveLength(0);
});

it('rejects invented people or categories in dedicated query edits',async()=>{
  for(const query of [
    {period:'all',from:null,to:null,recorder:'outsider',category:null,merchant:null},
    {period:'all',from:null,to:null,recorder:'all',category:'식비',groupCategory:'missing',merchant:null}
  ]){
    const ai=new AiService(store,{generate:async()=>({actions:[{op:'setWidgetQuery',index:0,value:null,widget:null,query}]})});
    await expect(ai.design(a,group,'조회 변경',template('paper'))).rejects.toThrow();
  }

  expect(store.dashboards(a,group)).toHaveLength(0);
});

function multiNotePlan(){
  return {actions:[...notePlan().actions,...notePlan().actions]};
}

it('maps multiple literal notes by target aliases and reserves only one copy call',async()=>{
  const generate=vi.fn().mockResolvedValueOnce(multiNotePlan()).mockResolvedValueOnce({notes:[{target:'note1',title:'휴식',content:'수고했어'},{target:'note0',title:'장보기',content:'우유'}]});

  const doc=template('paper');
  const original=structuredClone(doc);

  const result=await new AiService(store,{generate}).design(a,group,'제목 장보기 내용 우유, 제목 휴식 내용 수고했어',doc);

  expect(result.document.widgets.slice(0,5)).toEqual(original.widgets);
  expect(doc).toEqual(original);

  expect(result.document.widgets.slice(5).map(w=>({title:w.title,content:w.content}))).toEqual([{title:'장보기',content:'우유'},{title:'휴식',content:'수고했어'}]);

  expect(generate).toHaveBeenCalledTimes(2);
  expect(generate.mock.calls[1][3]).toEqual({grammarMode:'standard',timeoutMs:30000});

  expect(store.db.prepare('SELECT requests FROM ai_usage WHERE user_id=?').get(a)?.requests).toBe(2);
  expect(store.dashboards(a,group)).toHaveLength(0);
});

it.each(['duplicate','invented','missing','unknown'])('rejects %s multi-note copies without mutating or saving the input',async kind=>{
  const notes=[{target:'note0',title:'장보기',content:'우유'},{target:'note1',title:'휴식',content:'수고했어'}];

  if(kind==='duplicate')notes[1].target='note0';
  if(kind==='invented')notes[1].content='원문에 없는 내용';
  if(kind==='missing')notes.pop();
  if(kind==='unknown')notes[1].target='note99';

  const doc=template('paper'),
    original=structuredClone(doc);

  const generate=vi.fn().mockResolvedValueOnce(multiNotePlan()).mockResolvedValueOnce({notes});
  await expect(new AiService(store,{generate}).design(a,group,'장보기 우유 휴식 수고했어',doc)).rejects.toThrow();

  expect(doc).toEqual(original);
  expect(store.dashboards(a,group)).toHaveLength(0);
});

it('rechecks authorization after multi-note copying and enforces its usage reservation',async()=>{
  const generate=vi.fn().mockResolvedValueOnce(multiNotePlan()).mockImplementationOnce(async()=>{
    store.leave(b,group);
    return {notes:[{target:'note0',title:'휴식',content:''},{target:'note1',title:'산책',content:''}]};
  });

  await expect(new AiService(store,{generate}).design(b,group,'휴식 산책',template('paper'))).rejects.toThrow('가계부를 찾을');

  generate.mockReset().mockResolvedValue(multiNotePlan());
  store.db.prepare('INSERT INTO ai_usage VALUES(?,?,?)').run(a,seoulDate(new Date()),19);

  await expect(new AiService(store,{generate}).design(a,group,'휴식 산책',template('paper'))).rejects.toThrow('한도');
  expect(generate).toHaveBeenCalledTimes(1);
  expect(store.dashboards(a,group)).toHaveLength(0);
});

it('normalizes compact notes to safe decorative widgets while retaining literal-copy checks',async()=>{
  const note={title:'모델 제목',content:'모델 본문',width:'half',color:'#FFF2CC',rotation:3};
  const generate=vi.fn().mockResolvedValueOnce({actions:[{op:'appendNote',note}]}).mockResolvedValueOnce({title:'휴식',content:'수고했어'});

  const doc=template('paper');
  const result=await new AiService(store,{generate}).design(a,group,'제목 휴식 내용 수고했어',doc);

  expect(result.document.widgets.slice(0,5)).toEqual(doc.widgets);

  expect(result.document.widgets[5]).toMatchObject({
    kind:'note',
    title:'휴식',
    content:'수고했어',
    width:'half',
    color:'#FFF2CC',
    rotation:3,
    budget:null,
    query:{period:'all',ownerId:null,category:null,merchant:null}
  });

  expect(generate.mock.calls[0][0].properties.actions.items.oneOf.some((item:any)=>item.properties.op.const==='appendNote')).toBe(true);
  expect(store.dashboards(a,group)).toHaveLength(0);
});

it.each([{query:{ownerId:'outside'}},{color:'url(https://example.test)'},{rotation:9},{kind:'html'}])('rejects unsafe compact note fields before a copy request: %j',async extra=>{
  const note={title:'휴식',content:'수고했어',width:'half',color:'#FFF2CC',rotation:0,...extra};
  const generate=vi.fn().mockResolvedValue({actions:[{op:'appendNote',note}]});

  await expect(new AiService(store,{generate}).design(a,group,'메모 추가',template('paper'))).rejects.toThrow();
  expect(generate).toHaveBeenCalledTimes(1);
  expect(store.dashboards(a,group)).toHaveLength(0);
});

it.each([90000,105001])('bounds multi-note copying by remaining request budget after %i ms',async elapsed=>{
  let now=1000000;
  const clock=vi.spyOn(Date,'now').mockImplementation(()=>now);

  try{
    const generate=vi.fn().mockImplementationOnce(async()=>{
      now+=elapsed;
      return multiNotePlan();
    }).mockResolvedValueOnce({notes:[{target:'note0',title:'휴식',content:''},{target:'note1',title:'산책',content:''}]});

    const operation=new AiService(store,{generate}).design(a,group,'휴식 산책',template('paper'));

    if(elapsed<105000){
      await operation;
      expect(generate.mock.calls[1][3]).toEqual({grammarMode:'standard',timeoutMs:15000});
    }
    else{
      await expect(operation).rejects.toThrow('완료하지');
      expect(generate).toHaveBeenCalledTimes(1);
      expect(store.db.prepare('SELECT requests FROM ai_usage WHERE user_id=?').get(a)?.requests).toBe(1);
    }
  }finally{
    clock.mockRestore();
  }
});
