// Independent rescore for eval-local.ts's standard app-source-v2 protocol.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {extractionPrompt,extractionMaxTokens,parseExtraction,validateEvidence} from '../../domain/extraction/extraction';
import {extractionCases} from '../corpus/extraction';
import {extractionHoldoutCases} from '../corpus/extraction-holdout';
import {extractionDateCases} from '../corpus/extraction-dates';
import {extractionNameCases} from '../corpus/extraction-names';
const [source,destination]=process.argv.slice(2);
assert.ok(source&&destination,'Pass source report and new verification path');
const sha=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex');
const hashFile=async(file:string)=>{const h=createHash('sha256');for await(const b of createReadStream(file))h.update(b);return h.digest('hex');};
const bytes=await readFile(source),r=JSON.parse(bytes.toString());
assert.equal(r.protocol,'app-source-v2');assert.equal(r.status,'completed');
assert.deepEqual(r.changedSources,[]);assert.equal(r.modelUnchanged,true);
assert.equal(r.fieldOrder,'default');assert.equal(r.yearGate,true);
for(const flag of ['sourceCopy','unconstrained','dateFormat','freshContext','evidenceCopy'])assert.equal(r[flag],false,`Unsupported experimental flag: ${flag}`);
assert.equal(typeof r.discourageThoughts,'boolean');
assert.deepEqual(r.generation,{temperature:0,maxTokens:extractionMaxTokens,contextSize:4096,thoughtTokens:0});
assert.equal(r.promptSha256,sha(extractionPrompt));
const files=['experiments/extraction/eval-local.ts','domain/extraction/extraction-grammar.ts','experiments/extraction/source-copy-grammar.ts','experiments/extraction/source-evidence-grammar.ts','domain/extraction/extraction.ts','domain/extraction/extraction-year.ts','domain/contracts.ts','experiments/corpus/extraction.ts','experiments/corpus/extraction-holdout.ts','experiments/corpus/extraction-dates.ts','experiments/corpus/extraction-names.ts','package.json','package-lock.json'];
assert.deepEqual(Object.keys(r.selectedSourceHashes).sort(),files.slice().sort());
for(const file of files)assert.equal(await hashFile(file),r.selectedSourceHashes[file],file);
assert.equal(await hashFile(r.model.path),r.model.sha256);
const suites={all:[...extractionCases,...extractionHoldoutCases],development:extractionCases,holdout:extractionHoldoutCases,dates:extractionDateCases,names:extractionNameCases};
assert.ok(Object.hasOwn(suites,r.suite));
const cases=suites[r.suite as keyof typeof suites];
assert.equal(r.fixturesSha256,sha(JSON.stringify(cases)));
assert.equal(r.results.length,cases.length);assert.equal(r.expectedTotal,cases.length);assert.equal(r.total,cases.length);
let passed=0;const failures:string[]=[];
for(const [index,test] of cases.entries()){
 const row=r.results[index];assert.equal(row.id,test.id);assert.equal(row.provenance,test.provenance);
 let correct=false;
 if(row.error!==undefined){assert.equal(typeof row.error,'string');assert.ok(row.error.length);}
 else{
  const parsed=parseExtraction(JSON.stringify(row.output)),first=parsed.transactions[0];
  const issues=parsed.transactions.map(t=>validateEvidence(t,test.raw));
  assert.deepEqual(row.evidenceIssues,issues);
  const expected=test.expected;
  correct=parsed.transactions.length===expected.count&&Object.entries(expected).every(([key,value])=>key==='count'||first?.[key as keyof typeof first]===value)&&issues.every(list=>list.every(issue=>issue==='date:missing'&&'date' in expected&&expected.date===null));
 }
 assert.equal(row.correct,correct,test.id);if(correct)passed++;else failures.push(test.id);
}
assert.equal(r.passed,passed);assert.equal(r.successful,passed===cases.length);
assert.equal(sha(await readFile(source)),sha(bytes),'Report changed during verification');
const result={status:'verified',source,sourceSha256:sha(bytes),suite:r.suite,passed,total:cases.length,failures,qualityPassed:passed===cases.length,scope:'Recomputed complete fixture fields/count/source evidence and current source/model hashes. Desktop diagnostic only; does not independently prove inference execution or native/issuer readiness.'};
await writeFile(destination,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(result));
