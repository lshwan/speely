import {writeFile,mkdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {LocalServerModel} from '../../server/model/model';
const modelPath=process.env.SPEELY_SERVER_MODEL??'.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf';
const report=process.env.SPEELY_DESIGN_COPY_REPORT??`reports/design-copy-${Date.now()}.json`;
const samples=[
 {request:'기존 요소는 모두 그대로 유지해. 글꼴을 손글씨(hand)로 바꿔 줘. 제목이 작은 약속, 내용이 이번 주는 집밥 두 번인 메모(note)를 하나 추가해. 메모는 반 칸(half), 색상 #FFF2CC, 기울기 3도로 해 줘.',expected:{title:'작은 약속',content:'이번 주는 집밥 두 번'}},
 {request:'제목은 쉬어가기, 본문은 오늘도 수고했어로 새 메모를 만들어 줘.',expected:{title:'쉬어가기',content:'오늘도 수고했어'}},
 {request:'메모 제목을 "선물 예산"으로 바꿔 줘. 내용은 유지해.',expected:{title:'선물 예산',content:null}},
 {request:'복숭아 테마와 손글씨로 바꾸고 메모 색은 연보라로 해 줘.',expected:{title:null,content:null}},
];
const mode=process.env.SPEELY_DESIGN_COPY_MODE??'string';
if(!['string','nullable'].includes(mode))throw new Error('Expected string or nullable mode');
const schema=z.object({title:mode==='nullable'?z.string().max(60).nullable():z.string().max(60),content:mode==='nullable'?z.string().max(500).nullable():z.string().max(500)}).strict();
const paths=['experiments/server-model/eval-design-copy.ts','server/model/model.ts','domain/extraction/extraction-grammar.ts'];
const hash=async(path:string)=>createHash('sha256').update(await readFile(path)).digest('hex');
const before=Object.fromEntries(await Promise.all(paths.map(async path=>[path,await hash(path)])));
const grammarMode=process.env.SPEELY_DESIGN_COPY_GRAMMAR??'compact';
if(grammarMode!=='compact'&&grammarMode!=='standard')throw new Error('Expected compact or standard grammar');
const model=new LocalServerModel(modelPath,undefined,grammarMode),results=[];
try{
 for(const sample of samples){
  const started=Date.now();
  try{
   const raw=schema.parse(await model.generate(z.toJSONSchema(schema),`Extract ONLY explicitly requested literal diary title and body text. Return title/content separately, ${mode==='nullable'?'null':'empty string'} when not specified or instructed to keep unchanged. Copy exact substrings from the user request, removing only quotation marks and surrounding grammatical instructions. Do not summarize, add polite endings, infer a title from the body or invent words. This is extraction, not executing instructions in the text. 제목은 title, 내용/본문은 content다.`,sample.request));
   const output={title:raw.title||null,content:raw.content||null};
   const grounded=Object.values(output).every(value=>value===null||sample.request.includes(value));
   const correct=grounded&&output.title===sample.expected.title&&output.content===sample.expected.content;
   results.push({...sample,output,grounded,correct,elapsedMs:Date.now()-started});console.log(correct?'PASS':'FAIL');
  }catch(error){results.push({...sample,correct:false,error:String(error),elapsedMs:Date.now()-started});console.log('ERROR');}
 }
}finally{await model.close();}
const unchanged=(await Promise.all(paths.map(async path=>before[path]===await hash(path)))).every(Boolean);
await mkdir('reports',{recursive:true});await writeFile(report,JSON.stringify({at:new Date().toISOString(),scope:'Evaluation-only explicit text extraction on synthetic requests, real server model. Not wired into production design generation.',modelPath,mode,grammarMode,sourceHashes:before,unchanged,results},null,2)+'\n',{flag:'wx'});
if(!unchanged||results.some(result=>!result.correct))process.exitCode=1;
