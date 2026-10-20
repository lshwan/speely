import {isDeepStrictEqual} from 'node:util';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {AiService} from '../../server/model/ai';
import {JevClient} from '../../server/model/jev-client';
import {Store} from '../../server/store';
import {LocalServerModel} from '../../server/model/model';
import {seoulDate,selectTransactions,summarize} from '../../domain/ledger';
import {template} from '../../domain/templates';
if(!process.env.TYPESAFE_API_KEY)throw new Error('TYPESAFE_API_KEY is required: chat questions are answered by Jev, design by the server model');

const modelPath=process.env.SPEELY_SERVER_MODEL;
if(!modelPath)throw new Error('SPEELY_SERVER_MODEL must point to an actual GGUF');
const reportPath=process.env.SPEELY_CATEGORIES_REPORT??'reports/server-categories-eval.json';
const hashes=Object.fromEntries(await Promise.all(['server/model/ai.ts','server/model/model.ts','domain/ledger.ts','domain/contracts.ts','experiments/server-model/eval-server-categories.ts'].map(async file=>[file,createHash('sha256').update(await readFile(file)).digest('hex')])));
const model=new LocalServerModel(modelPath),store=new Store();
const me=randomUUID(),spouse=randomUUID();
for(const [id,name] of [[me,'테스터'],[spouse,'배우자']])store.db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(id,`${id}@example.test`,name,'unused');
const group=store.createGroup(me,'합성 카테고리 시험').id;store.join(spouse,store.invite(me,group).token);
const snack=store.addGroupCategory(me,group,{name:'아이 간식',baseCategory:'식비'});
const dining=store.addGroupCategory(me,group,{name:'주말 외식',baseCategory:'식비'});
const base={merchant:'합성가게',issuer:'삼성',currency:'KRW',date:seoulDate(new Date()),time:'12:00',kind:'purchase',installments:1,category:'식비',classification:'confirmed',source:'manual',sourceKey:null,refundOf:null};
store.import(me,group,[{...base,clientId:randomUUID(),amount:5000,groupCategoryId:snack.id,payerId:spouse,consumerId:me},{...base,clientId:randomUUID(),amount:8000,groupCategoryId:snack.id,payerId:me,consumerId:spouse},{...base,clientId:randomUUID(),amount:21000,groupCategoryId:dining.id,payerId:me,consumerId:spouse},{...base,clientId:randomUUID(),amount:3000,payerId:me,consumerId:me}]);
const cases=[
 {prompt:'이번 달 아이 간식 카테고리의 전체 합계는?',category:'식비',groupCategoryId:snack.id,payerId:null,consumerId:null,total:13000},
 {prompt:'이번 달 내가 아이 간식 카테고리에 쓴 돈은?',category:'식비',groupCategoryId:snack.id,payerId:null,consumerId:me,total:5000},
 {prompt:'이번 달 내 카드로 아이 간식 카테고리에 쓴 돈은?',category:'식비',groupCategoryId:snack.id,payerId:me,consumerId:null,total:8000},
 {prompt:'이번 달 전체 식비는 얼마야?',category:'식비',groupCategoryId:null,payerId:null,consumerId:null,total:37000},
];
const results:unknown[]=[];let failed=0;let lastRaw:unknown;const ai=new AiService(store,{generate:async(schema,system,input,options)=>{lastRaw=undefined;lastRaw=await model.generate(schema,system,input,options);return lastRaw;}},new JevClient(store));
async function record(result:Record<string,unknown>){results.push({...result,rawModelOutput:lastRaw});await writeFile(reportPath,JSON.stringify({createdAt:new Date().toISOString(),provenance:'Synthetic development fixtures with actual server GGUF/AiService/SQLite; not held-out accuracy or browser/native evidence',modelPath,hashes,completed:results.length===cases.length+2,results},null,2)+'\n');}
try{
 for(const expected of cases){const started=Date.now();try{
  const actual=await ai.chat(me,group,expected.prompt),q=actual.query;
  const passed=!!q&&q.period==='this-month'&&q.ownerId===null&&(q.payerId??null)===expected.payerId&&(q.consumerId??null)===expected.consumerId&&q.category===expected.category&&(q.groupCategoryId??null)===expected.groupCategoryId&&q.merchant===null&&actual.summary?.total===expected.total;
  if(!passed)failed++;await record({expected,passed,elapsedMs:Date.now()-started,query:q,total:actual.summary?.total,text:actual.text});console.log(passed?'PASS':'FAIL',expected.prompt,JSON.stringify(q),actual.summary?.total);
 }catch(error){failed++;await record({expected,passed:false,elapsedMs:Date.now()-started,error:String(error)});console.log('ERROR',String(error));}}
 const prompt='첫 번째 합계 위젯을 이번 달 아이 간식 카테고리 전체 합계로 바꾸고, 다이어리를 복숭아 테마로 바꿔줘.';const started=Date.now();
 try{const document=(await ai.design(me,group,prompt,template('paper'))).document,q=document.widgets[0].query;
 const passed=document.theme==='peach'&&q.period==='this-month'&&q.ownerId===null&&(q.payerId??null)===null&&(q.consumerId??null)===null&&q.category==='식비'&&q.groupCategoryId===snack.id&&q.merchant===null;
 if(!passed)failed++;await record({prompt,passed,elapsedMs:Date.now()-started,document});console.log(passed?'PASS':'FAIL','design',JSON.stringify(q));
 }catch(error){failed++;await record({prompt,passed:false,elapsedMs:Date.now()-started,error:String(error)});console.log('ERROR',String(error));}
 const styledBase=template('paper');
 styledBase.widgets[0].query={period:'this-month',ownerId:null,payerId:spouse,consumerId:me,category:'식비',groupCategoryId:snack.id,merchant:null};
 const stylePrompt='첫 번째 합계 위젯의 색상만 #E8DFF5로, 기울기만 -3도로 바꿔 줘. 다른 요소와 내용, 모든 조회 조건은 그대로 유지해.';
 const styleStarted=Date.now();
 try{
  const document=(await ai.design(me,group,stylePrompt,styledBase)).document;
  const expected=structuredClone(styledBase);expected.widgets[0].color='#E8DFF5';expected.widgets[0].rotation=-3;
  const total=summarize(selectTransactions(store.transactions(me,group),document.widgets[0].query)).total;
  const passed=isDeepStrictEqual(document,expected)&&total===5000;
  if(!passed)failed++;await record({prompt:stylePrompt,passed,elapsedMs:Date.now()-styleStarted,document,total});console.log(passed?'PASS':'FAIL','style retains shared category and people filters',total);
 }catch(error){failed++;await record({prompt:stylePrompt,passed:false,elapsedMs:Date.now()-styleStarted,error:String(error)});console.log('ERROR',String(error));}
 const changed=[];
 for(const [path,sha] of Object.entries(hashes))if(createHash('sha256').update(await readFile(path)).digest('hex')!==sha)changed.push(path);
 if(changed.length)throw new Error('Evaluation sources changed: '+changed.join(', '));
}finally{await model.close();store.close();}
if(failed)process.exitCode=1;
