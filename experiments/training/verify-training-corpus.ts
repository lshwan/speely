// Verify completed corpus evidence and separate false transactions from omissions.
import {readFile,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {extractionPrompt,parseExtraction,validateEvidence} from '../../domain/extraction/extraction';
const reportPath=process.argv[2]??'reports/training-v4-corpus-eval.json';
const destination=process.argv[3]??'reports/training-v4-corpus-verification.json';
if(resolve(reportPath)===resolve(destination))throw Error('Verification must not overwrite evaluation evidence');
const digest=async(path:string)=>{const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return h.digest('hex');};
await writeFile(destination,JSON.stringify({status:'running',reportPath})+'\n');
try{
 const report=JSON.parse(await readFile(reportPath,'utf8'));
 if(report.status!=='completed'||!Array.isArray(report.results)||report.results.length!==240||report.total!==240||report.expectedTotal!==240)throw Error('Require a completed 240-case evaluation');
 if(!Array.isArray(report.changed)||report.changed.length)throw Error('Evaluation inputs changed');
 const corpus='.cache/extraction-training-v4/test.jsonl';
 const required=[corpus,'experiments/training/eval-training-corpus.ts','domain/extraction/extraction-grammar.ts','domain/extraction/extraction.ts','domain/extraction/extraction-year.ts','domain/contracts.ts','package-lock.json'];
 if(report.promptPath!==undefined&&report.promptPath!==null){
  if(typeof report.promptPath!=='string'||!report.promptPath||required.includes(report.promptPath))throw Error('Invalid candidate prompt path');
  required.push(report.promptPath);
 }
 if(!report.hashes||required.some(f=>typeof report.hashes[f]!=='string')||Object.keys(report.hashes).length!==required.length+1)throw Error('Missing evidence fingerprints');
 if(report.promptPath||report.promptSha256!==undefined){
  const prompt=report.promptPath?await readFile(report.promptPath,'utf8'):extractionPrompt;
  if(createHash('sha256').update(prompt).digest('hex')!==report.promptSha256)throw Error('Prompt fingerprint mismatch');
 }
 const modelFiles=Object.keys(report.hashes).filter(f=>!required.includes(f));
 if(modelFiles.length!==1||!modelFiles[0].endsWith('.gguf'))throw Error('Missing model fingerprint');
 for(const [file,expected] of Object.entries(report.hashes))if(await digest(file)!==expected)throw Error(`Fingerprint mismatch: ${file}`);
 const cases=(await readFile(corpus,'utf8')).trim().split('\n').map(line=>{const row=JSON.parse(line);return {input:row.messages[1].content,expected:parseExtraction(row.messages[2].content).transactions};});
 const fields=['issuer','merchant','amount','currency','date','time','kind','installments','category'] as const;
 const metrics={passed:0,negativeTotal:0,negativePassed:0,falseTransactionCases:0,omittedTransactionCases:0,unparseableCases:0,fieldMismatches:{} as Record<string,number>};
 for(let i=0;i<cases.length;i++){
  const result=report.results[i],{input,expected}=cases[i],negative=expected.length===0;
  if(result.id!==i+1||result.negative!==negative)throw Error('Mismatched case identity');
  if(negative)metrics.negativeTotal++;
  let correct=false;
  if(result.error!==undefined){metrics.unparseableCases++;}
  else{
   const actual=parseExtraction(JSON.stringify(result.output)).transactions;
   if(actual.length>expected.length)metrics.falseTransactionCases++;
   if(actual.length<expected.length)metrics.omittedTransactionCases++;
   const mismatches=expected.flatMap((row,index)=>fields.filter(field=>actual[index]?.[field]!==row[field]));
   for(const field of new Set(mismatches))metrics.fieldMismatches[field]=(metrics.fieldMismatches[field]??0)+1;
   const issues=actual.flatMap((row,index)=>validateEvidence(row,input).filter(issue=>!(issue==='date:missing'&&expected[index]?.date===null)));
   correct=actual.length===expected.length&&!mismatches.length&&!issues.length;
  }
  if(correct!==result.correct)throw Error(`Incorrect result score: ${i+1}`);
  if(correct){metrics.passed++;if(negative)metrics.negativePassed++;}
 }
 if(metrics.negativeTotal!==48||metrics.negativeTotal!==report.negativeTotal||metrics.negativePassed!==report.negativePassed||metrics.passed!==report.passed||report.successful!==(metrics.passed===240))throw Error('Incorrect aggregate score');
 await writeFile(destination,JSON.stringify({status:'verified',reportPath,reportSha256:await digest(reportPath),total:240,...metrics,qualityPassed:metrics.passed===240,scope:'Integrity and score verification of synthetic desktop evidence; error cases cannot be counted as known false transactions or omissions.'},null,2)+'\n');
 console.log(JSON.stringify(metrics));
}catch(error){await writeFile(destination,JSON.stringify({status:'failed',reportPath,error:String(error)},null,2)+'\n');throw error;}
