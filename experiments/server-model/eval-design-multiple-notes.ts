import {randomUUID,createHash} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {Store} from '../../server/store';
import {AiService} from '../../server/model/ai';
import {LocalServerModel} from '../../server/model/model';
import {template} from '../../shared/templates';
const modelPath=process.env.SPEELY_SERVER_MODEL??'.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf';
const reportPath=process.env.SPEELY_MULTINOTE_REPORT??`reports/design-multiple-notes-${Date.now()}.json`;
const samples=[
 {prompt:'기존 요소는 모두 유지해. 메모 두 개를 추가해. 첫째 제목은 "장보기", 본문은 "우유와 달걀". 둘째 제목은 "주말 약속", 본문은 "토요일에 산책하기".',expected:[{title:'장보기',content:'우유와 달걀'},{title:'주말 약속',content:'토요일에 산책하기'}]},
 {prompt:'기존 요소는 그대로 두고 메모를 두 개 만들어 줘. 제목이 작은 약속이고 내용이 이번 주는 집밥 두 번인 메모 하나, 제목이 쉬어가기이고 내용이 오늘도 수고했어인 메모 하나를 추가해.',expected:[{title:'작은 약속',content:'이번 주는 집밥 두 번'},{title:'쉬어가기',content:'오늘도 수고했어'}]},
];
const paths=['server/model/ai.ts','server/model/model.ts','shared/contracts.ts','shared/templates.ts','experiments/server-model/eval-design-multiple-notes.ts'];
const hashes=async()=>Object.fromEntries(await Promise.all(paths.map(async p=>[p,createHash('sha256').update(await readFile(p)).digest('hex')])));
const before=await hashes();const digest=createHash('sha256');for await(const chunk of createReadStream(modelPath))digest.update(chunk);const modelSha256=digest.digest('hex');
const store=new Store(),user=randomUUID();store.db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(user,'multi-note@example.test','합성 사용자','unused');const group=store.createGroup(user,'시험').id;
const model=new LocalServerModel(modelPath),calls:{elapsedMs:number;passed:boolean;errorName?:string;errorMessage?:string;outputChars?:number;ops?:string[]}[]=[],ai=new AiService(store,{generate:async(...args:Parameters<LocalServerModel['generate']>)=>{const started=Date.now();try{const output=await model.generate(...args);calls.push({elapsedMs:Date.now()-started,passed:true,outputChars:JSON.stringify(output).length,ops:(output as {actions?:{op:string}[]}).actions?.map(action=>action.op)});return output;}catch(error){const cause=(error as {cause?:Error}).cause;calls.push({elapsedMs:Date.now()-started,passed:false,errorName:cause?.name??(error as Error).name,errorMessage:cause?.message});throw error;}}}),results=[];
try{
 for(const sample of samples){
  const document=template('paper'),started=Date.now(),callStart=calls.length;
  try{
   const result=await ai.design(user,group,sample.prompt,document);
   const added=result.document.widgets.slice(document.widgets.length);
   const unchanged=isDeepStrictEqual(result.document.widgets.slice(0,document.widgets.length),document.widgets);
   const actual=added.map(w=>({kind:w.kind,title:w.title,content:w.content}));
   const passed=unchanged&&isDeepStrictEqual(actual,sample.expected.map(e=>({kind:'note',...e})));
   results.push({...sample,actual,unchanged,passed,calls:calls.slice(callStart),elapsedMs:Date.now()-started});console.log(passed?'PASS':'FAIL',JSON.stringify(actual));
  }catch(error){results.push({...sample,passed:false,error:String(error),calls:calls.slice(callStart),elapsedMs:Date.now()-started});console.log('ERROR',String(error));}
 }
}finally{await model.close();store.close();}
const sourcesUnchanged=isDeepStrictEqual(before,await hashes());
await mkdir('reports',{recursive:true});await writeFile(reportPath,JSON.stringify({at:new Date().toISOString(),modelPath,modelSha256,sourceHashes:before,sourcesUnchanged,scope:'Actual AiService and server model on two synthetic multi-note requests; no UI/save or general accuracy claim',results},null,2)+'\n',{flag:'wx'});
if(!sourcesUnchanged||results.some(r=>!r.passed))process.exitCode=1;
