import {readFile,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {parseExtraction,validateEvidence,extractionUserMessage,extractionMaxTokens} from '../../domain/extraction/extraction';
const source='reports/extraction-layout-diagnostic.json',destination='reports/extraction-layout-verification.json';
const sha=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
async function fileHash(path:string){const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex');}
await writeFile(destination,JSON.stringify({status:'running',source})+'\n');
try{
 const bytes=await readFile(source),report=JSON.parse(bytes.toString());
 assert.equal(report.status,'completed');assert.deepEqual(report.changed,[]);
 const corpus='.cache/extraction-training-v4/valid.jsonl';
 const files=[resolve('.models/extraction-lora-v4-1200-retry-q8.gguf'),corpus,'experiments/extraction/eval-extraction-layout.ts','domain/extraction/extraction-grammar.ts','domain/extraction/extraction.ts','domain/extraction/extraction-year.ts','domain/contracts.ts','package-lock.json'];
 assert.deepEqual(Object.keys(report.hashes).sort(),files.sort());for(const file of files)assert.equal(await fileHash(file),report.hashes[file]);
 assert.deepEqual(report.generation,{temperature:0,maxTokens:extractionMaxTokens,contextSize:4096,thoughtTokens:0,discourageThoughts:true});
 const cases=(await readFile(corpus,'utf8')).trim().split('\n').map(line=>JSON.parse(line));assert.equal(cases.length,240);
 assert.equal(report.selection.length,20);assert.equal(report.results.length,40);
 const selected=new Map<number,string>(report.selection.map((row:{id:number;bucket:string})=>[row.id,row.bucket]));assert.equal(selected.size,20);
 const buckets=new Map<string,number>(),seen=new Set<string>();
 const metrics=()=>({passed:0,positiveTotal:0,negativeTotal:0,negativePassed:0,omissions:0,falseTransactions:0,errors:0});
 const totals={raw:metrics(),'single-line':metrics()};
 const fields=['issuer','merchant','amount','currency','date','time','kind','installments','category'] as const;
 for(const [id,bucket] of selected){assert.ok(Number.isInteger(id)&&id>=1&&id<=240);buckets.set(bucket,(buckets.get(bucket)??0)+1);}
 for(const bucket of ['labelled','merchant-first','issuer-line','approval-line','three-lines','single-line'])assert.equal(buckets.get(bucket),2);
 for(let i=0;i<8;i++)assert.equal(buckets.get(`negative-family-${i}`),1);assert.equal(buckets.size,14);
 for(const result of report.results){
  const bucket=selected.get(result.id);assert.ok(bucket);assert.equal(result.bucket,bucket);assert.ok(result.variant==='raw'||result.variant==='single-line');
  const variant=result.variant as keyof typeof totals,key=`${result.id}:${variant}`;assert.ok(!seen.has(key));seen.add(key);
  const row=cases[result.id-1],wrapped=String(row.messages[1].content);assert.ok(wrapped.endsWith('\n/no_think'));
  const raw=wrapped.slice(0,-'\n/no_think'.length),expected=parseExtraction(row.messages[2].content).transactions;
  const negative=expected.length===0,stats=totals[variant];assert.equal(negative,bucket.startsWith('negative-family-'));
  if(negative)stats.negativeTotal++;else stats.positiveTotal++;
  if(result.error!==undefined){assert.equal(result.correct,false);assert.equal(result.output,undefined);stats.errors++;continue;}
  assert.equal(result.negative,negative);assert.equal(result.inputSha256,sha(extractionUserMessage(variant==='raw'?raw:raw.replace(/\r?\n/g,' '))));
  const actual=parseExtraction(JSON.stringify(result.output)).transactions;
  const mismatch=expected.flatMap((t,index)=>fields.filter(field=>actual[index]?.[field]!==t[field]).map(field=>`${index}:${field}`));
  const issues=actual.flatMap((t,index)=>validateEvidence(t,raw).filter(issue=>!(issue==='date:missing'&&expected[index]?.date===null)));
  assert.deepEqual(result.mismatch,mismatch);assert.deepEqual(result.evidenceIssues,issues);
  const correct=actual.length===expected.length&&!mismatch.length&&!issues.length;assert.equal(result.correct,correct);
  if(correct){stats.passed++;if(negative)stats.negativePassed++;}
  if(actual.length<expected.length)stats.omissions++;if(actual.length>expected.length)stats.falseTransactions++;
 }
 for(const stats of Object.values(totals)){assert.equal(stats.positiveTotal,12);assert.equal(stats.negativeTotal,8);}
 const improved:number[]=[],regressed:number[]=[];
 for(const id of selected.keys()){
  const a=report.results.find((r:{id:number;variant:string})=>r.id===id&&r.variant==='raw'),b=report.results.find((r:{id:number;variant:string})=>r.id===id&&r.variant==='single-line');assert.ok(a&&b);
  if(!a.correct&&b.correct)improved.push(id);if(a.correct&&!b.correct)regressed.push(id);
 }
 const evidence={status:'verified',source,sourceSha256:sha(bytes),totals,improved,regressed,scope:'Recomputed scores/input hashes of the recorded 20-case development selection with 8 source fingerprints. Does not establish full-corpus quality, memory/performance, mobile or issuer support.'};
 await writeFile(destination,JSON.stringify(evidence,null,2)+'\n');console.log(JSON.stringify(evidence));
}catch(error){await writeFile(destination,JSON.stringify({status:'failed',source,error:String(error)},null,2)+'\n');throw error;}
