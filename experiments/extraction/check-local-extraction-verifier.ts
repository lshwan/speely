// Tampered-report controls. These are integrity tests, not additional model runs.
import {mkdtemp,readFile,writeFile,rm,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const source=process.argv[2];assert.ok(source,'Pass a completed standard evaluation report');
const base=JSON.parse(await readFile(source,'utf8'));
const dir=await mkdtemp(join(tmpdir(),'speely-extraction-integrity-'));
try{
 const controls:[string,(r:any)=>void,boolean][]=[
  ['consistent',()=>{},true],
  ['running',r=>{r.status='running';},false],
  ['missing-row',r=>{r.results.pop();},false],
  ['wrong-prompt',r=>{r.promptSha256='0'.repeat(64);},false],
  ['wrong-model',r=>{r.model.sha256='0'.repeat(64);},false],
  ['wrong-source',r=>{r.selectedSourceHashes['domain/extraction/extraction.ts']='0'.repeat(64);},false],
  ['false-score',r=>{r.results[0].correct=!r.results[0].correct;},false],
  ['error-as-pass',r=>{r.results[0].error='timeout';r.results[0].correct=true;},false],
 ];
 for(const [name,mutate,valid] of controls){
  const report=structuredClone(base);mutate(report);
  const input=join(dir,name+'.json'),output=join(dir,name+'-verified.json');await writeFile(input,JSON.stringify(report));
  const result=spawnSync('npx',['tsx','experiments/extraction/verify-local-extraction.ts',input,output],{encoding:'utf8',timeout:60000});
  assert.equal(result.status===0,valid,name+result.stderr);
  if(valid){
   const bytes=await readFile(output);assert.equal(JSON.parse(bytes.toString()).status,'verified');
   const repeat=spawnSync('npx',['tsx','experiments/extraction/verify-local-extraction.ts',input,output],{timeout:60000});
   assert.notEqual(repeat.status,0);assert.deepEqual(await readFile(output),bytes);
  }else await assert.rejects(access(output));
  console.log(name,'PASS');
 }
 console.log('8 integrity controls passed; no additional model inference');
}finally{await rm(dir,{recursive:true,force:true});}
