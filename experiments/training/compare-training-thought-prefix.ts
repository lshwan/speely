// Compare completed reports while explicitly acknowledging the wrapper/script change.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const paths=['reports/training-v4-1200-retry-corpus-eval.json','reports/training-v4-1200-retry-discourage-corpus.json'];
const reports=await Promise.all(paths.map(async path=>JSON.parse(await readFile(path,'utf8'))));
const [before,after]=reports;
const verification=JSON.parse(await readFile('reports/training-v4-1200-retry-discourage-corpus-verification.json','utf8'));
const sha=async(path:string)=>createHash('sha256').update(await readFile(path)).digest('hex');
assert.equal(verification.status,'verified');assert.equal(verification.reportSha256,await sha(paths[1]));
const priorVerification=JSON.parse(await readFile('reports/training-v4-1200-retry-corpus-verification.json','utf8'));
assert.equal(priorVerification.status,'verified');assert.equal(priorVerification.reportSha256,await sha(paths[0]));
assert.equal(priorVerification.passed,before.passed);assert.equal(verification.passed,after.passed);
for(const report of reports){assert.equal(report.status,'completed');assert.equal(report.results.length,240);assert.deepEqual(report.changed,[]);}
assert.deepEqual(before.generation,after.generation);assert.equal(after.discourageThoughts,true);assert.notEqual(before.discourageThoughts,true);
assert.deepEqual(Object.keys(before.hashes).sort(),Object.keys(after.hashes).sort());
const different=Object.keys(before.hashes).filter(path=>before.hashes[path]!==after.hashes[path]);
assert.deepEqual(different,['experiments/training/eval-training-corpus.ts']);
const result={
 sourceReports:await Promise.all(paths.map(async path=>({path,sha256:await sha(path)}))),
 identicalInputs:Object.keys(before.hashes).filter(path=>!different.includes(path)),intentionalScriptDifference:different,
 improved:[] as number[],regressed:[] as number[],
 before:{total:before.passed,negative:before.negativePassed,positive:before.passed-before.negativePassed},
 after:{total:after.passed,negative:after.negativePassed,positive:after.passed-after.negativePassed},
 scope:'Same trained weights, corpus and generation settings; optional chat wrapper is changed. Synthetic development families only; no app adoption or issuer qualification.',
};
for(let i=0;i<240;i++){
 const a=before.results[i],b=after.results[i];assert.equal(a.id,i+1);assert.equal(b.id,i+1);assert.equal(a.negative,b.negative);
 if(!a.correct&&b.correct)result.improved.push(i+1);if(a.correct&&!b.correct)result.regressed.push(i+1);
}
await writeFile('reports/training-v4-thought-prefix-comparison.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({before:result.before,after:result.after,improved:result.improved.length,regressed:result.regressed.length}));
