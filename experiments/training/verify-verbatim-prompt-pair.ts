// Paired synthetic name-copy diagnostic. Does not qualify a model for release.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {extractionPrompt,parseExtraction,validateEvidence,prepareExtractionReview} from '../../shared/extraction/extraction';
import {extractionNameCases} from '../corpus/extraction-names';
const promptPath='experiments/corpus/prompts/extraction-verbatim-candidate.txt';
const args=process.argv.slice(2);
assert.ok(args.length===0||args.length===3,'Pass control report, candidate report and new verification path');
const paths=args.length?args.slice(0,2):['reports/training-v4-verbatim-control-names.json','reports/training-v4-verbatim-candidate-names.json'];
const destination=args[2]??'reports/training-v4-verbatim-pair-verification.json';
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
async function digest(path:string){const h=createHash('sha256');for await(const bytes of createReadStream(path))h.update(bytes);return h.digest('hex');}
// Reserve a new output before validation; never overwrite earlier evidence.
await writeFile(destination,JSON.stringify({status:'running'})+'\n',{flag:'wx'});
try{
 const reports=await Promise.all(paths.map(async p=>JSON.parse(await readFile(p,'utf8'))));
 const prompts=[extractionPrompt,await readFile(promptPath,'utf8')];
 const metrics=[];
 for(const [index,report] of reports.entries()){
  assert.equal(report.status,'completed');assert.equal(report.suite,'names');assert.equal(report.total,6);assert.equal(report.results.length,6);
  assert.deepEqual(report.changedSources,[]);assert.equal(report.modelUnchanged,true);
  assert.equal(report.promptSha256,hash(prompts[index]));
  assert.equal(await digest(report.model.path),report.model.sha256);
  for(const [path,expected] of Object.entries(report.selectedSourceHashes))assert.equal(await digest(path),expected,path);
  let passed=0,reviewPassed=0;
  for(const [i,test] of extractionNameCases.entries()){
   const result=report.results[i];assert.equal(result.id,test.id);
   let correct=false;
   if(!result.error){
    const rows=parseExtraction(JSON.stringify(result.output)).transactions,first=rows[0],expected=test.expected;
    correct=rows.length===expected.count&&first?.amount===expected.amount&&first?.merchant===expected.merchant&&first?.date===expected.date&&first?.kind===expected.kind&&rows.every(row=>validateEvidence(row,test.raw).length===0);
    const review=first&&prepareExtractionReview(first,test.raw);
    if(rows.length===1&&review&&review.merchant===expected.merchant&&review.amount===expected.amount&&review.date===expected.date&&review.kind===expected.kind&&review.issues.length===0)reviewPassed++;
   }
   assert.equal(result.correct,correct,test.id);if(correct)passed++;
  }
  assert.equal(report.passed,passed);assert.equal(report.successful,passed===6);
  metrics.push({passed,reviewPassed,total:6});
 }
 const [before,after]=reports;
 for(const key of ['model','generation','fixturesSha256','grammarSha256','noYearGrammarSha256','discourageThoughts','fieldOrder','sourceCopy','evidenceCopy','freshContext','yearGate','dateFormat','unconstrained'])assert.deepEqual(before[key],after[key],key);
 const { [promptPath]: candidatePromptHash,...shared }=after.selectedSourceHashes;
 assert.equal(candidatePromptHash,hash(prompts[1]));assert.deepEqual(before.selectedSourceHashes,shared);
 const changed=extractionNameCases.filter((_,i)=>JSON.stringify(before.results[i].output)!==JSON.stringify(after.results[i].output)).map(row=>row.id);
 const result={status:'verified',reportSha256:await Promise.all(paths.map(digest)),control:metrics[0],candidate:metrics[1],changedOutputs:changed,scope:'Six synthetic development name probes. Review score includes existing whitespace cleanup; no issuer, mobile or full-corpus qualification.'};
 await writeFile(destination,JSON.stringify(result,null,2)+'\n');console.log(result);
}catch(error){await writeFile(destination,JSON.stringify({status:'failed',error:String(error)})+'\n');throw error;}
