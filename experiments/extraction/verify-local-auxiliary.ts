// Re-score recorded outputs against repository fixtures; this cannot prove model execution by itself.
import {readFile,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {tableMappingSchema,validateTableMapping} from '../../shared/extraction/table-mapping';
import {tableCategorySchema} from '../../shared/extraction/table-category';
import {auxiliaryMappings,auxiliaryCategories} from '../corpus/local-auxiliary';
const [source,destination]=process.argv.slice(2);
if(!source||!destination||resolve(source)===resolve(destination))throw Error('Distinct source and destination paths required');
const digest=async(path:string)=>{const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return h.digest('hex');};
await writeFile(destination,JSON.stringify({status:'running',source})+'\n',{flag:'wx'});
try{
 const bytes=await readFile(source);
 const report=JSON.parse(bytes.toString());
 assert.equal(report.status,'completed');assert.deepEqual(report.changed,[]);
 assert.deepEqual(report.settings,{temperature:0,contextSize:4096,mappingMaxTokens:150,categoryMaxTokens:40,thoughtTokens:0});
 assert.equal(typeof report.modelPath,'string');assert.ok(report.modelPath.endsWith('.gguf'));
 const files=[report.modelPath,'experiments/extraction/eval-local-auxiliary.ts','experiments/corpus/local-auxiliary.ts','shared/extraction/table-mapping.ts','shared/extraction/table-category.ts','shared/extraction/extraction.ts','shared/contracts.ts','src/model/local-model.ts','package-lock.json'];
 assert.deepEqual(Object.keys(report.hashes).sort(),[...files].sort());
 for(const file of files)assert.equal(await digest(file),report.hashes[file],`Fingerprint mismatch: ${file}`);
 const cases=[...auxiliaryMappings.map(p=>({...p,task:'mapping'})),...auxiliaryCategories.map(p=>({...p,task:'category'}))];
 assert.equal(report.total,cases.length);assert.equal(report.results.length,cases.length);
 const metrics={mapping:{passed:0,total:auxiliaryMappings.length},category:{passed:0,total:auxiliaryCategories.length},errors:0};
 for(const [index,p] of cases.entries()){
  const result=report.results[index];assert.equal(result.id,p.id);assert.equal(result.task,p.task);
  assert.ok(Number.isFinite(result.elapsedMs)&&result.elapsedMs>=0);
  let correct=false;
  if(result.error!==undefined){
   assert.equal(typeof result.error,'string');assert.ok(result.error.length>0);assert.equal(result.actual,undefined);metrics.errors++;
  }else{
   assert.deepEqual(result.expected,p.expected);
   const actual=(p.task==='mapping'?tableMappingSchema:tableCategorySchema).parse(result.actual);
   if('headers' in p)validateTableMapping(actual,p.headers);
   correct=Object.entries(p.expected).every(([key,value])=>actual[key as keyof typeof actual]===value);
  }
  assert.equal(result.correct,correct,`Score mismatch: ${p.id}`);
  if(correct)metrics[p.task as 'mapping'|'category'].passed++;
 }
 const passed=metrics.mapping.passed+metrics.category.passed;
 assert.equal(report.passed,passed);assert.equal(report.successful,passed===cases.length);
 assert.equal(await digest(source),createHash('sha256').update(bytes).digest('hex'),'Report changed while verifying');
 await writeFile(destination,JSON.stringify({status:'verified',source,sourceSha256:createHash('sha256').update(bytes).digest('hex'),modelPath:report.modelPath,modelSha256:report.hashes[report.modelPath],passed,total:cases.length,...metrics,qualityPassed:report.successful,scope:'Recorded-output score and current file integrity only. Not proof of inference execution, device compatibility or real issuer coverage.'},null,2)+'\n');
 console.log(JSON.stringify({passed,total:cases.length,...metrics}));
}catch(error){await writeFile(destination,JSON.stringify({status:'failed',source,error:String(error)},null,2)+'\n');throw error;}
