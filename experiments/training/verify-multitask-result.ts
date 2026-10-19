import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import assert from 'node:assert/strict';
import {parseExtraction,validateEvidence,extractionPrompt} from '../../shared/extraction/extraction';
import {tableMappingPrompt,tableMappingSchema,validateTableMapping} from '../../shared/extraction/table-mapping';
import {tableCategoryPrompt,tableCategorySchema} from '../../shared/extraction/table-category';
const path=process.argv[2];assert(path&&path.endsWith('.json'),'JSON report path required');
const report=JSON.parse(await readFile(path,'utf8'));assert.equal(report.status,'completed');assert.deepEqual(report.changed,[]);
for(const [file,expected] of Object.entries(report.hashes)){
 const hash=createHash('sha256');for await(const bytes of createReadStream(file))hash.update(bytes);assert.equal(hash.digest('hex'),expected,`Input changed: ${file}`);
}
const fixtures=(await readFile(report.corpus,'utf8')).trim().split('\n').map(line=>JSON.parse(line).messages);
assert.equal(report.results.length,fixtures.length);assert.equal(new Set(report.results.map((r:{id:number})=>r.id)).size,fixtures.length);
const counts:Record<string,{passed:number;total:number}>={},failures:Record<string,unknown>[]=[],extractionOnly={passed:0,total:0};
for(const result of report.results){
 assert(Number.isInteger(result.id)&&result.id>0&&result.id<=fixtures.length);
 const messages=fixtures[result.id-1],prompt=messages[0].content,input=messages[1].content,expected=JSON.parse(messages[2].content);
 const task=prompt===extractionPrompt?'extraction':prompt===tableMappingPrompt?'mapping':prompt===tableCategoryPrompt?'category':null;assert(task);
 const bucket=task==='extraction'&&input.includes('\t')?'table':task;assert.equal(result.bucket,bucket);
 const mismatches:string[]=[];
 try{
  if(task==='extraction'){
   const actual=parseExtraction(result.output).transactions,wanted=parseExtraction(JSON.stringify(expected)).transactions;
   if(actual.length!==wanted.length)mismatches.push('count');
   wanted.forEach((row,index)=>{for(const field of ['issuer','merchant','amount','currency','date','time','kind','installments','category'] as const)if(row[field]!==actual[index]?.[field])mismatches.push(`${index}:${field}`);});
   actual.forEach((row,index)=>mismatches.push(...validateEvidence(row,input).filter(issue=>!(issue==='date:missing'&&wanted[index]?.date===null)).map(issue=>`${index}:evidence:${issue}`)));
  }else{
   const actual=(task==='mapping'?tableMappingSchema:tableCategorySchema).parse(JSON.parse(result.output));
   if(task==='mapping'){
    const headers:string[]=[];for(const line of input.split('\n')){const match=/^(\d+): (.*)$/.exec(line);if(match)headers[Number(match[1])-1]=match[2];}validateTableMapping(actual,headers);
   }
   for(const [key,value] of Object.entries(expected))if(actual[key as keyof typeof actual]!==value)mismatches.push(key);
  }
 }catch{mismatches.push('invalid-output');}
 assert.equal(result.correct,!mismatches.length,`Score disagrees at ${result.id}`);
 counts[bucket]??={passed:0,total:0};counts[bucket].total++;if(!mismatches.length)counts[bucket].passed++;
 if(task==='extraction'){extractionOnly.total++;if(!mismatches.some(field=>!/^\d+:category$/.test(field)))extractionOnly.passed++;}
 if(mismatches.length)failures.push({id:result.id,bucket,mismatches});
}
assert.deepEqual(counts,report.metrics);
assert.equal(report.total,fixtures.length);assert.equal(report.passed,Object.values(counts).reduce((n,row)=>n+row.passed,0));
const verified={verifiedAt:new Date().toISOString(),reportSha256:createHash('sha256').update(await readFile(path)).digest('hex'),inputHashesMatched:true,counts,extractionOnlyIgnoringCategory:extractionOnly,failures,scope:'Independent rescore of saved desktop outputs against unchanged synthetic fixtures. Excluding category is a diagnostic for Jev separation, not an end-to-end Jev score. No new inference or runtime qualification.'};
await writeFile(path.replace(/\.json$/,'.verified.json'),JSON.stringify(verified,null,2)+'\n');console.log(JSON.stringify(verified,null,2));
