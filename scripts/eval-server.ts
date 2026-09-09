import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {AiService} from '../server/ai';
import {Store} from '../server/store';
import {LocalServerModel} from '../server/model';
import {template} from '../shared/templates';
import {seoulDate} from '../shared/ledger';
let generated='';
const model=new LocalServerModel(process.env.SPEELY_SERVER_MODEL??'.models/hf_Qwen_Qwen3-1.7B.Q8_0.gguf',chunk=>{generated+=chunk;});
const store=new Store();const user=randomUUID();
store.db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(user,'synthetic@example.test','테스터','unused');
const group=store.createGroup(user,'합성 테스트').id;
store.import(user,group,[{clientId:randomUUID(),merchant:'스타벅스',issuer:'삼성',amount:5500,currency:'KRW',date:seoulDate(new Date()),time:'12:00',kind:'purchase',installments:1,category:'카페',classification:'confirmed',source:'manual',sourceKey:null,refundOf:null,payerId:user,consumerId:user}]);
const ai=new AiService(store,model);const results=[];
try{
  for(const mode of ['chat','design'] as const){
    const started=Date.now();generated='';
    try{
      const output=mode==='chat'?await ai.chat(user,group,'이번 달 내가 카페에서 쓴 돈은 얼마야?'):await ai.design(user,group,'복숭아 색 테마로 바꿔 줘. 기존 요소는 유지해.',template('paper'));
      const correct=mode==='chat'?('summary' in output&&output.summary?.total===5500&&output.query?.category==='카페'&&output.query?.merchant===null&&output.query?.ownerId===null&&output.query?.consumerId===user&&(output.query?.payerId??null)===null):('document' in output&&output.document.theme==='peach');
      results.push({mode,correct,elapsedMs:Date.now()-started,output});console.log(mode,correct?'PASS':'FAIL');
    }catch(error){const cause=error instanceof Error?String(error.cause??''):'';results.push({mode,correct:false,elapsedMs:Date.now()-started,error:String(error),cause,generated});console.log(mode,String(error),cause,generated.slice(0,400));}
  }
}finally{console.log('Runtime',JSON.stringify(model.runtimeInfo));await model.close();store.close();}
await writeFile('reports/server-model-eval.json',JSON.stringify({createdAt:new Date().toISOString(),provenance:'synthetic data, real server model inference',results},null,2));
if(results.some(r=>!r.correct))process.exitCode=1;
