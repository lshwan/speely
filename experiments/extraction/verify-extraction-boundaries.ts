import {readFile,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {parseExtraction,validateEvidence,extractionUserMessage,extractionMaxTokens} from '../../domain/extraction/extraction';
import {extractionInputs} from '../../domain/extraction/extraction-batch';
import {extractionBoundaryCases} from './extraction-boundary-cases';
const source='reports/extraction-boundary-diagnostic.json',destination='reports/extraction-boundary-verification.json';
const sha=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex');
async function hashFile(file:string){const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');}
await writeFile(destination,JSON.stringify({status:'running',source})+'\n');
try{
 const bytes=await readFile(source),report=JSON.parse(bytes.toString());assert.equal(report.status,'completed');assert.deepEqual(report.changed,[]);
 const files=[resolve('.models/extraction-lora-v4-1200-retry-q8.gguf'),'experiments/extraction/eval-extraction-boundaries.ts','experiments/extraction/extraction-boundary-cases.ts','domain/extraction/extraction-grammar.ts','domain/extraction/extraction.ts','domain/extraction/extraction-batch.ts','domain/extraction/csv-framing.ts','domain/extraction/extraction-year.ts','domain/contracts.ts','package-lock.json'];
 assert.deepEqual(Object.keys(report.hashes).sort(),files.sort());for(const file of files)assert.equal(await hashFile(file),report.hashes[file]);
 assert.deepEqual(report.generation,{temperature:0,maxTokens:extractionMaxTokens,contextSize:4096,thoughtTokens:0,discourageThoughts:true});
 assert.equal(report.results.length,16);const seen=new Set<string>();
 const totals={raw:{correct:0,rejected:0,wrongCount:0},'single-line':{correct:0,rejected:0,wrongCount:0}};
 for(const result of report.results){
  const fixture=extractionBoundaryCases.find(row=>row.id===result.id);assert.ok(fixture);assert.ok(result.variant==='raw'||result.variant==='single-line');
  const variant=result.variant as keyof typeof totals,key=`${result.id}:${variant}`;assert.ok(!seen.has(key));seen.add(key);
  const parts=extractionInputs(fixture.raw);assert.equal(result.sectionCount,parts.length);assert.ok(result.inputSha256.length>0&&result.inputSha256.length<=parts.length);
  assert.deepEqual(result.inputSha256,parts.slice(0,result.inputSha256.length).map(part=>sha(extractionUserMessage(variant==='raw'?part:part.replace(/\r?\n/g,' ')))));
  const outputs=(result.outputs as unknown[]).map(output=>parseExtraction(JSON.stringify(output))),actual=outputs.flatMap(output=>output.transactions);
  assert.ok(outputs.length<=result.inputSha256.length&&outputs.length>=result.inputSha256.length-1);
  if(result.error===undefined){assert.equal(outputs.length,parts.length);assert.equal(result.inputSha256.length,parts.length);assert.ok(outputs.every(output=>output.transactions.length>0));}
  else {assert.equal(typeof result.error,'string');assert.ok(result.error.length>0);totals[variant].rejected++;}
  const mismatch=fixture.expected.flatMap((expected,index)=>Object.entries(expected).filter(([field,value])=>actual[index]?.[field as keyof typeof expected]!==value).map(([field])=>`${index}:${field}`));
  const issues=outputs.flatMap((output,index)=>output.transactions.flatMap(t=>validateEvidence(t,parts[index])));
  assert.deepEqual(result.mismatch,mismatch);assert.deepEqual(result.evidenceIssues,issues);
  const correct=!result.error&&actual.length===fixture.expected.length&&!mismatch.length&&!issues.length;assert.equal(result.correct,correct);
  if(correct)totals[variant].correct++;if(!result.error&&actual.length!==fixture.expected.length)totals[variant].wrongCount++;
 }
 const improved:string[]=[],regressed:string[]=[];
 for(const fixture of extractionBoundaryCases){
  const a=report.results.find((r:{id:string;variant:string})=>r.id===fixture.id&&r.variant==='raw'),b=report.results.find((r:{id:string;variant:string})=>r.id===fixture.id&&r.variant==='single-line');assert.ok(a&&b);
  if(!a.correct&&b.correct)improved.push(fixture.id);if(a.correct&&!b.correct)regressed.push(fixture.id);
 }
 const evidence={status:'verified',source,sourceSha256:sha(bytes),totals,improved,regressed,scope:'Eight synthetic boundary probes, input hashes and factual fields/count/source evidence rechecked. Rejected imports are separate from accepted wrong counts. No category accuracy, issuer/mobile support or production adoption claim.'};
 await writeFile(destination,JSON.stringify(evidence,null,2)+'\n');console.log(JSON.stringify(evidence));
}catch(error){await writeFile(destination,JSON.stringify({status:'failed',source,error:String(error)},null,2)+'\n');throw error;}
