import {randomUUID,createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {writeFile,mkdir,rm,stat} from 'node:fs/promises';
import {AiService} from '../../server/model/ai';
import {JevClient} from '../../server/model/jev-client';
import {Store} from '../../server/store';
import {LocalServerModel} from '../../server/model/model';
import {template} from '../../domain/templates';
import {seoulDate} from '../../domain/ledger';
if(!process.env.TYPESAFE_API_KEY)throw new Error('TYPESAFE_API_KEY is required: chat questions are answered by Jev, design by the server model');
const modelPath=process.env.SPEELY_SERVER_MODEL??'.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf';
const reportPath=process.env.SPEELY_SERVER_REPORT??'reports/server-model-eval.json';
await mkdir('reports',{recursive:true});await rm(reportPath,{force:true});
async function digest(path:string){const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex');}
const selectedSources=['experiments/server-model/eval-server.ts','domain/extraction/extraction-grammar.ts','server/model/model.ts','server/model/ai.ts','server/store.ts','domain/contracts.ts','domain/ledger.ts','domain/templates.ts','package.json','package-lock.json'];
async function fingerprint(){return Object.fromEntries(await Promise.all(selectedSources.map(async path=>[path,await digest(path)])));}
const sourceBefore=await fingerprint();const modelBefore=await digest(modelPath);const modelBytes=(await stat(modelPath)).size;
let generated='';
const model=new LocalServerModel(modelPath,chunk=>{generated+=chunk;});
const store=new Store();const user=randomUUID();
store.db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(user,'synthetic@example.test','테스터','unused');
const group=store.createGroup(user,'합성 테스트').id;
store.import(user,group,[{clientId:randomUUID(),merchant:'스타벅스',issuer:'삼성',amount:5500,currency:'KRW',date:seoulDate(new Date()),time:'12:00',kind:'purchase',installments:1,category:'카페',classification:'confirmed',source:'manual',sourceKey:null,refundOf:null,payerId:user,consumerId:user}]);
const ai=new AiService(store,model,new JevClient(store));const results=[];let runtime:unknown;const document=template('paper');const expectedDesign=structuredClone({...document,theme:'peach'});
try{
  for(const mode of ['chat','design'] as const){
    const started=Date.now();generated='';
    try{
      const output=mode==='chat'?await ai.chat(user,group,'이번 달 내가 카페에서 쓴 돈은 얼마야?'):await ai.design(user,group,'복숭아 색 테마로 바꿔 줘. 기존 요소는 유지해.',document);
      const correct=mode==='chat'?('summary' in output&&output.summary?.total===5500&&output.query?.category==='카페'&&output.query?.merchant===null&&output.query?.ownerId===null&&output.query?.consumerId===user&&(output.query?.payerId??null)===null):('document' in output&&isDeepStrictEqual(output.document,expectedDesign));
      results.push({mode,correct,elapsedMs:Date.now()-started,output});console.log(mode,correct?'PASS':'FAIL');
    }catch(error){const cause=error instanceof Error?String(error.cause??''):'';results.push({mode,correct:false,elapsedMs:Date.now()-started,error:String(error),cause,generated});console.log(mode,String(error),cause,generated.slice(0,400));}
  }
}finally{runtime=model.runtimeInfo;console.log('Runtime',JSON.stringify(runtime));await model.close();store.close();}
const sourceAfter=await fingerprint();const modelAfter=await digest(modelPath);
const changedSources=selectedSources.filter(path=>sourceBefore[path]!==sourceAfter[path]);
const modelUnchanged=modelBefore===modelAfter;
const passed=results.length===2&&results.every(r=>r.correct)&&changedSources.length===0&&modelUnchanged;
await writeFile(reportPath,JSON.stringify({createdAt:new Date().toISOString(),provenance:'synthetic data, real server model inference; no UI or VPS performance claim',model:{path:modelPath,bytes:modelBytes,sha256:modelBefore,unchanged:modelUnchanged},runtime,host:{platform:process.platform,arch:process.arch,node:process.version},selectedSourceHashes:sourceBefore,changedSources,passed,results},null,2)+'\n');
if(!passed)process.exitCode=1;
