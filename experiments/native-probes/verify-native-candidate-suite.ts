import {readFile,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {extractionPrompt,extractionUserMessage,extractionMaxTokens,parseExtraction,validateEvidence} from '../../shared/extraction/extraction';
import {extractionOutputGrammar} from '../../shared/extraction/extraction-output-grammar';
import {extractionCases} from '../corpus/extraction';
import {extractionHoldoutCases} from '../corpus/extraction-holdout';
const [reportPath,fixturePath,modelPath,destination]=process.argv.slice(2);
if(!reportPath||!fixturePath||!modelPath||!destination)throw Error('Expected report, fixture, model and new verification path');
const digest=async(path:string)=>{const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex');};
// Exclusive creation protects both prior evaluations and verification records.
await writeFile(destination,JSON.stringify({status:'running'})+'\n',{flag:'wx'});
try{
 const report=JSON.parse(await readFile(reportPath,'utf8')),fixture=JSON.parse(await readFile(fixturePath,'utf8'));
 assert.equal(report.protocol,'android-candidate-suite-v1');assert.equal(fixture.protocol,report.protocol);
 assert.equal(report.status,'completed');assert.ok(['ranchu','goldfish'].includes(report.hardware));
 assert.equal(report.modelSha256,await digest(modelPath));assert.equal(report.fixtureSha256,await digest(fixturePath));
 const expectedPaths=['experiments/native-probes/prepare-native-candidate-suite.ts','android/app/src/androidTest/java/app/speely/diary/NativeCandidateSuiteTest.java','android/app/src/main/java/app/speely/diary/NativeInference.java','shared/extraction/extraction.ts','shared/extraction/extraction-year.ts','shared/contracts.ts','shared/extraction/extraction-output-grammar.ts','experiments/corpus/extraction.ts','experiments/corpus/extraction-holdout.ts','package-lock.json'];
 assert.deepEqual(Object.keys(fixture.hashes).sort(),expectedPaths.sort());
 for(const [path,hash] of Object.entries(fixture.hashes))assert.equal(await digest(path),hash,`Source changed: ${path}`);
 const cases=[...extractionCases,...extractionHoldoutCases];assert.equal(cases.length,20);assert.equal(report.expectedTotal,20);
 assert.equal(report.results.length,20);assert.equal(fixture.cases.length,20);
 const results=cases.map((test,index)=>{
  const f=fixture.cases[index],r=report.results[index];assert.equal(r.id,test.id);assert.equal(r.expired,false);
  assert.deepEqual(f,{id:test.id,raw:test.raw,expected:test.expected,messages:[{role:'system',content:extractionPrompt},{role:'user',content:extractionUserMessage(test.raw)}],grammar:extractionOutputGrammar(test.raw),maxTokens:extractionMaxTokens});
  try{
   const rows=parseExtraction(r.output).transactions;
   const mismatch=Object.entries(test.expected).filter(([key,value])=>key==='count'?rows.length!==value:(rows[0] as unknown as Record<string,unknown>)?.[key]!==value).map(([key])=>key);
   const issues=rows.flatMap(row=>validateEvidence(row,test.raw).filter(issue=>!(issue==='date:missing'&&'date' in test.expected&&test.expected.date===null)));
   return {id:test.id,correct:!mismatch.length&&!issues.length,mismatch,evidenceIssues:issues};
  }catch(error){return {id:test.id,correct:false,error:String(error)};}
 });
 const passed=results.filter(r=>r.correct).length;
 await writeFile(destination,JSON.stringify({status:'verified',reportSha256:await digest(reportPath),fixtureSha256:await digest(fixturePath),modelSha256:report.modelSha256,total:20,passed,qualityPassed:passed===20,results,scope:'Fixed synthetic Android JNI diagnostics; expected fields only, not real issuer, category accuracy, UI persistence, physical-device or model adoption evidence.'},null,2)+'\n');
 console.log(JSON.stringify({passed,total:20,integrityVerified:true}));
}catch(error){await writeFile(destination,JSON.stringify({status:'failed',error:String(error)})+'\n');throw error;}
