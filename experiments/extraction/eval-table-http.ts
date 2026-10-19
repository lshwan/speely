import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extractionInputs} from '../../domain/extraction/extraction-batch';
import {extractionPrompt,extractionUserMessage,extractionMaxTokens,parseExtraction,prepareExtractionReview} from '../../domain/extraction/extraction';
import {grammar} from '../../domain/generated/extraction-grammar.json';
import {tableRaw,tableExpected} from '../corpus/extraction-table';
import {tableSafetyCases} from '../corpus/extraction-table-safety';
const origin=process.env.SPEELY_EVAL_ORIGIN??'http://127.0.0.1:18791';
const url=new URL(origin);if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Isolated loopback engine required');
const source=JSON.parse(await readFile('reports/qwen35-candidate-source.json','utf8'));
const hash=(input:string|Buffer)=>createHash('sha256').update(input).digest('hex');
if(hash(await readFile(source.path))!==source.sha256)throw Error('Candidate model changed');
const models=await(await fetch(origin+'/v1/models')).json() as {data:{id:string}[]};
if(models.data.length!==1||models.data[0].id!==source.path)throw Error('Unexpected model server');
const engine=JSON.parse(await readFile('reports/qwen35-engine-source.json','utf8'));
const reportPath=process.env.SPEELY_EVAL_REPORT??'reports/table-qwen35-http.json';
const report={createdAt:new Date().toISOString(),provenance:'Actual isolated llama.cpp HTTP inference; frozen synthetic table development and safety probes. Different engine/template from app; not device, WASM, or issuer qualification.',source,engine,promptSha256:hash(extractionPrompt),grammarSha256:hash(grammar),fixtureSha256:hash(JSON.stringify({tableRaw,tableSafetyCases})),settings:{temperature:0,maxTokens:extractionMaxTokens,reasoning:false,reasoningBudget:0,context:4096},results:[] as Record<string,unknown>[],complete:false};
const probes=[...extractionInputs(tableRaw).map((raw,index)=>({id:`development-${index+1}`,raw,expected:{count:1,fields:tableExpected[index],allowedIssues:[] as string[]}})),...tableSafetyCases];
for(const probe of probes){
 const started=Date.now();let output='';
 try{
  const response=await fetch(origin+'/v1/chat/completions',{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(120000),body:JSON.stringify({model:source.path,messages:[{role:'system',content:extractionPrompt},{role:'user',content:extractionUserMessage(probe.raw)}],temperature:0,max_tokens:extractionMaxTokens,grammar,chat_template_kwargs:{enable_thinking:false},stream:false})});
  if(!response.ok)throw Error(`Inference HTTP ${response.status}: ${await response.text()}`);
  const completion=await response.json() as any;output=completion.choices?.[0]?.message?.content;
  if(typeof output!=='string')throw Error('No model output');
  const rawRows=parseExtraction(output).transactions,reviewed=rawRows.map(row=>prepareExtractionReview(row,probe.raw));
  const correct=rawRows.length===probe.expected.count&&rawRows.every(row=>Object.entries(probe.expected.fields??{}).every(([key,value])=>(row as any)[key]===value))&&reviewed.every(row=>row.issues.every(issue=>probe.expected.allowedIssues?.includes(issue)));
  report.results.push({id:probe.id,correct,elapsedMs:Date.now()-started,output,reviewed,usage:completion.usage,finishReason:completion.choices?.[0]?.finish_reason});console.log(probe.id,correct?'PASS':'FAIL');
 }catch(error){report.results.push({id:probe.id,correct:false,elapsedMs:Date.now()-started,output,error:String(error)});console.log(probe.id,'FAIL',String(error));}
 await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');
}
report.complete=true;await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');
console.log('Correct',report.results.filter(row=>row.correct).length,'/',probes.length);if(report.results.some(row=>!row.correct))process.exitCode=1;
