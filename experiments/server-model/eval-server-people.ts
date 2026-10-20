import {randomUUID,createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {AiService} from '../../server/model/ai';
import {JevClient} from '../../server/model/jev-client';
import {Store} from '../../server/store';
import {LocalServerModel} from '../../server/model/model';
import {seoulDate} from '../../domain/ledger';
if(!process.env.TYPESAFE_API_KEY)throw new Error('TYPESAFE_API_KEY is required: chat questions are answered by Jev, design by the server model');

const modelPath=process.env.SPEELY_SERVER_MODEL;
if(!modelPath)throw new Error('SPEELY_SERVER_MODEL must point to an actual GGUF');
const reportPath=process.env.SPEELY_PEOPLE_REPORT??'reports/server-people-eval.json';
const sourceSha256=createHash('sha256').update(await readFile('server/model/ai.ts')).digest('hex');
const model=new LocalServerModel(modelPath);const store=new Store();
const me='00000000-0000-4000-8000-000000000001',spouse='00000000-0000-4000-8000-000000000002';
for(const [id,name] of [[me,'테스터'],[spouse,'배우자']])store.db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(id,`${id}@example.test`,name,'unused');
const group=store.createGroup(me,'합성 역할 시험').id;store.join(spouse,store.invite(me,group).token);
const row={clientId:randomUUID(),merchant:'합성카페',issuer:'삼성',amount:5500,currency:'KRW',date:seoulDate(new Date()),time:'12:00',kind:'purchase',installments:1,category:'카페',classification:'confirmed',source:'manual',sourceKey:null,refundOf:null,payerId:spouse,consumerId:me};
store.import(me,group,[row,{...row,clientId:randomUUID(),amount:9000,payerId:me,consumerId:spouse},{...row,clientId:randomUUID(),amount:3000,payerId:me,consumerId:null}]);
store.import(spouse,group,[{...row,clientId:randomUUID(),amount:2000,payerId:me}]);
const cases=[
  {prompt:'이번 달 내가 카페에서 쓴 돈은 얼마야?',ownerId:null,payerId:null,consumerId:me,category:'카페',total:7500},
  {prompt:'이번 달 배우자가 카페에서 쓴 돈은 얼마야?',ownerId:null,payerId:null,consumerId:spouse,category:'카페',total:9000},
  {prompt:'이번 달 내가 쓴 돈은 얼마야?',ownerId:null,payerId:null,consumerId:me,category:null,total:7500},
  {prompt:'이번 달 내 카드로 쓴 돈은 얼마야?',ownerId:null,payerId:me,consumerId:null,category:null,total:14000},
  {prompt:'이번 달 내가 등록한 내역의 합계는?',ownerId:me,payerId:null,consumerId:null,category:null,total:17500},
  {prompt:'이번 달 모든 사람의 소비 합계는?',ownerId:null,payerId:null,consumerId:null,category:null,total:19500},
];
const fixtureSha256=createHash('sha256').update(JSON.stringify(cases)).digest('hex');
const ai=new AiService(store,model,new JevClient(store));const results:unknown[]=[];let failures=0;
try{
  for(const expected of cases){
    const started=Date.now();
    try{
      const result=await ai.chat(me,group,expected.prompt);const q=result.query;
      const passed=!!q&&q.period==='this-month'&&q.ownerId===expected.ownerId&&(q.payerId??null)===expected.payerId&&(q.consumerId??null)===expected.consumerId&&q.category===expected.category&&q.merchant===null&&result.summary?.total===expected.total;
      if(!passed)failures++;
      results.push({expected,passed,elapsedMs:Date.now()-started,query:q,total:result.summary?.total,text:result.text});
      console.log(passed?'PASS':'FAIL',expected.prompt,JSON.stringify(q),result.summary?.total);
    }catch(error){failures++;results.push({expected,passed:false,elapsedMs:Date.now()-started,error:String(error)});console.log('ERROR',expected.prompt,String(error));}
    await writeFile(reportPath,JSON.stringify({createdAt:new Date().toISOString(),provenance:'synthetic development fixtures; actual AiService/SQLite and real server model, not browser/native UI or held-out quality proof',modelPath,sourceSha256,fixtureSha256,completed:results.length===cases.length,results},null,2)+'\n');
  }
}finally{await model.close();store.close();}
if(failures)process.exitCode=1;
