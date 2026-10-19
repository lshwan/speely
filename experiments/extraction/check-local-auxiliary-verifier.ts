// Fabricated verifier controls only: no model inference, never quality evidence.
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {auxiliaryMappings,auxiliaryCategories} from '../corpus/local-auxiliary';
const dir=await mkdtemp(join(tmpdir(),'speely-verifier-controls-'));
try{
 const modelPath=join(dir,'not-a-real-model.gguf');await writeFile(modelPath,'verifier control, no inference');
 const files=[modelPath,'experiments/extraction/eval-local-auxiliary.ts','experiments/corpus/local-auxiliary.ts','domain/extraction/table-mapping.ts','domain/extraction/table-category.ts','domain/extraction/extraction.ts','domain/contracts.ts','app/model/local-model.ts','package-lock.json'];
 const hashes=Object.fromEntries(await Promise.all(files.map(async f=>[f,createHash('sha256').update(await readFile(f)).digest('hex')])));
 const results=[...auxiliaryMappings.map(p=>({...p,task:'mapping'})),...auxiliaryCategories.map(p=>({...p,task:'category'}))].map(p=>({id:p.id,task:p.task,expected:p.expected,actual:p.expected,correct:true,elapsedMs:1}));
 const base={status:'completed',changed:[],settings:{temperature:0,contextSize:4096,mappingMaxTokens:150,categoryMaxTokens:40,thoughtTokens:0},modelPath,hashes,results,total:22,passed:22,successful:true};
 const controls:[string,(r:any)=>void,boolean][]=[
 ['consistent',()=>{},true],['running',r=>{r.status='running';},false],['missing-row',r=>{r.results.pop();},false],
 ['false-pass',r=>{r.results[0].actual={merchantColumn:1,amountColumn:2,dateColumn:3};},false],
 ['extra-authority',r=>{r.results[8].actual={category:'식비',confirmed:true};},false],
 ['wrong-hash',r=>{r.hashes['app/model/local-model.ts']='0'.repeat(64);},false],
 ['error-counted-pass',r=>{r.results[0]={id:'original-amount',task:'mapping',error:'timeout',correct:true,elapsedMs:1};},false],
 ['valid-quality-failure',r=>{r.results[0]={id:'original-amount',task:'mapping',error:'timeout',correct:false,elapsedMs:1};r.passed=21;r.successful=false;},true],
 ];
 for(const [name,mutate,valid] of controls){
  const report=structuredClone(base);mutate(report);
  const input=join(dir,name+'.json'),output=join(dir,name+'-verified.json');await writeFile(input,JSON.stringify(report));
  const result=spawnSync('npx',['tsx','experiments/extraction/verify-local-auxiliary.ts',input,output],{encoding:'utf8'});
  assert.equal(result.status===0,valid,name+result.stderr);
  assert.equal(JSON.parse(await readFile(output,'utf8')).status,valid?'verified':'failed');
  if(valid){const before=await readFile(output);const repeat=spawnSync('npx',['tsx','experiments/extraction/verify-local-auxiliary.ts',input,output]);assert.notEqual(repeat.status,0);assert.deepEqual(await readFile(output),before);}
  console.log(name,'PASS');
 }
 console.log('8 fabricated integrity controls passed; not model quality results');
}finally{await rm(dir,{recursive:true,force:true});}
