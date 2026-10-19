import {readFile,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {parseExtraction,validateEvidence} from '../../shared/extraction/extraction';
const input=process.env.SPEELY_MLX_REPORT??'reports/training-mlx-layout-diagnostic.json';
const output=process.env.SPEELY_MLX_VERIFICATION??'reports/training-mlx-layout-verification.json';
assert.notEqual(input,output,'Verification must not overwrite source report');
const report=JSON.parse(await readFile(input,'utf8'));
assert.equal(report.status,'completed');assert.deepEqual(report.changed,[]);
assert.equal(report.results.length,20);
for(const [path,expected] of Object.entries(report.hashes)){
 const digest=createHash('sha256');for await(const chunk of createReadStream(path))digest.update(chunk);
 assert.equal(digest.digest('hex'),expected,path);
}
const baseline=JSON.parse(await readFile('reports/extraction-layout-diagnostic.json','utf8'));
assert.equal(baseline.status,'completed');assert.deepEqual(baseline.changed,[]);
assert.deepEqual(report.selection,baseline.selection);
assert.deepEqual(report.results.map((r:any)=>({id:r.id,bucket:r.bucket})),report.selection);
const corpus=(await readFile('.cache/extraction-training-v4/valid.jsonl','utf8')).trim().split('\n').map(line=>JSON.parse(line));
const fields=['issuer','merchant','amount','currency','date','time','kind','installments','category'] as const;
function score(text:string,entry:any){
 const expected=parseExtraction(entry.messages[2].content).transactions;
 const wrapped=entry.messages[1].content as string;assert.ok(wrapped.endsWith('\n/no_think'));
 const raw=wrapped.slice(0,-10);
 try{
  const actual=parseExtraction(text).transactions;
  const mismatches=expected.flatMap((row,index)=>fields.filter(field=>actual[index]?.[field]!==row[field]).map(field=>`${index}:${field}`));
  const evidence=actual.flatMap((row,index)=>validateEvidence(row,raw).filter(issue=>!(issue==='date:missing'&&expected[index]?.date===null)));
  return {correct:actual.length===expected.length&&!mismatches.length&&!evidence.length,expected:expected.length,actual:actual.length,mismatches,evidence};
 }catch(error){return {correct:false,expected:expected.length,error:String(error)};}
}
const results=report.results.map((row:any)=>{
 const entry=corpus[row.id-1];
 assert.equal(row.userSha256,createHash('sha256').update(entry.messages[1].content).digest('hex'));
 const reference=baseline.results.find((r:any)=>r.id===row.id&&r.variant==='raw');assert.ok(reference);
 const prior=score(JSON.stringify(reference.output),entry),current=score(row.text,entry);
 assert.equal(prior.correct,reference.correct);
 return {id:row.id,bucket:row.bucket,mlx:current,gguf:prior};
});
const count=(key:'mlx'|'gguf')=>({correct:results.filter((r:any)=>r[key].correct).length,
 positiveCorrect:results.filter((r:any)=>r[key].expected>0&&r[key].correct).length,
 negativeCorrect:results.filter((r:any)=>r[key].expected===0&&r[key].correct).length,
 errors:results.filter((r:any)=>r[key].error).length});
const summary={mlx:count('mlx'),gguf:count('gguf')};
await writeFile(output,JSON.stringify({verified:true,reportSha256:createHash('sha256').update(await readFile(input)).digest('hex'),scope:report.scope,summary,results},null,2)+'\n');
console.log(summary);
