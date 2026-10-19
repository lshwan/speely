// Compare verified full-corpus reports; never promote an incomplete evaluation.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {extractionPrompt} from '../../shared/extraction/extraction';
const sources=[
 {report:'reports/training-v4-1200-retry-discourage-corpus.json',verification:'reports/training-v4-1200-retry-discourage-corpus-verification.json'},
 {report:'reports/training-v4-verbatim-corpus.json',verification:'reports/training-v4-verbatim-corpus-verification.json'},
];
const output='reports/training-v4-verbatim-comparison.json';
const digest=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex');
await writeFile(output,JSON.stringify({status:'pending',sources})+'\n');
try{
 const reports=await Promise.all(sources.map(async source=>{
  const bytes=await readFile(source.report),report=JSON.parse(bytes.toString());
  assert.equal(report.status,'completed','Comparison requires both completed evaluations');
  assert.equal(report.total,240);assert.equal(report.results.length,240);assert.deepEqual(report.changed,[]);
  const verification=JSON.parse(await readFile(source.verification,'utf8'));
  assert.equal(verification.status,'verified');assert.equal(verification.reportSha256,digest(bytes));
  assert.equal(verification.passed,report.passed);assert.equal(verification.negativePassed,report.negativePassed);
  return {report,verification,sha256:digest(bytes)};
 }));
 const [before,after]=reports.map(r=>r.report);
 assert.deepEqual(before.generation,after.generation);assert.equal(before.discourageThoughts,true);assert.equal(after.discourageThoughts,true);
 const promptPath='experiments/corpus/prompts/extraction-verbatim-candidate.txt';
 assert.equal(after.promptPath,promptPath);assert.equal(before.promptPath,undefined);
 const prompt=await readFile(promptPath,'utf8');assert.equal(after.promptSha256,digest(prompt));assert.equal(after.hashes[promptPath],digest(prompt));
 assert.equal(prompt.trimEnd(),extractionPrompt.replace('Copy merchant and issuer names in Korean.','Copy merchant and issuer names exactly as written in the source, preserving their original language, internal spaces, punctuation and branch numbers. Never translate, romanize, abbreviate or replace a name.').trimEnd());
 assert.deepEqual(Object.keys(after.hashes).filter(p=>p!==promptPath).sort(),Object.keys(before.hashes).sort());
 const differences=Object.keys(before.hashes).filter(p=>before.hashes[p]!==after.hashes[p]);
 assert.deepEqual(differences,['experiments/training/eval-training-corpus.ts']);
 const improved:number[]=[],regressed:number[]=[];
 for(let i=0;i<240;i++){
  const a=before.results[i],b=after.results[i];assert.equal(a.id,i+1);assert.equal(b.id,i+1);assert.equal(a.negative,b.negative);
  if(!a.correct&&b.correct)improved.push(i+1);if(a.correct&&!b.correct)regressed.push(i+1);
 }
 const metrics=reports.map(({verification:v})=>({passed:v.passed,positivePassed:v.passed-v.negativePassed,negativePassed:v.negativePassed,falseTransactions:v.falseTransactionCases,omissions:v.omittedTransactionCases,unparseable:v.unparseableCases,fieldMismatches:v.fieldMismatches}));
 const evidence={status:'compared',sources:sources.map((source,i)=>({...source,sha256:reports[i].sha256})),before:metrics[0],after:metrics[1],improved,regressed,identicalInputs:Object.keys(before.hashes).filter(p=>!differences.includes(p)),intentionalDifferences:{script:differences,prompt:promptPath},scope:'Same trained weights, synthetic corpus, grammar and generation settings. Prompt and evaluator prompt-loading support changed. Historical verifier fingerprints bind prior evidence; this is not a fresh control run, held-out issuer qualification, mobile validation or authorization to adopt the candidate.'};
 await writeFile(output,JSON.stringify(evidence,null,2)+'\n');console.log(JSON.stringify({before:metrics[0],after:metrics[1],improved:improved.length,regressed:regressed.length}));
}catch(error){await writeFile(output,JSON.stringify({status:'failed',sources,error:String(error)},null,2)+'\n');throw error;}
