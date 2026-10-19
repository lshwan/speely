import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {parseExtraction,validateEvidence} from '../../domain/extraction/extraction';
const reportPath='reports/android-4b-native-probe.json';
const fixturePath='.cache/android-headless-fixture.json';
const report=JSON.parse(await readFile(reportPath,'utf8'));
const fixture=JSON.parse(await readFile(fixturePath,'utf8'));
assert.equal(report.passed,true);assert.equal(report.expired,false);
assert.equal(report.hardware,'ranchu');
assert.equal(report.modelSha256,'3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597');
assert.equal(report.modelBytes,2497281120);
const rows=parseExtraction(report.output).transactions;
assert.equal(rows.length,1);
for(const [key,value] of Object.entries(fixture.expected)) assert.equal(rows[0][key as keyof typeof rows[0]],value);
assert.deepEqual(validateEvidence(rows[0],fixture.raw),[]);
for(const key of ['openMs','inferenceMs','totalMs']) assert.ok(Number.isFinite(report[key])&&report[key]>0);
assert.ok((await readFile('.cache/android-4b-native-probe.log','utf8')).includes('OK (1 test)'));
const hashes:Record<string,string>={};
for(const path of [reportPath,fixturePath,'.cache/android-4b-native-probe.log','.cache/candidate-probe-app-build.log','android/app/build/outputs/apk/debug/app-debug.apk','.cache/android-4b-probe-installed.apk','android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk','android/app/src/androidTest/java/app/speely/diary/NativeCandidateModelTest.java','domain/extraction/extraction.ts','experiments/native-probes/prepare-android-headless-probe.ts','experiments/native-probes/verify-android-candidate-probe.ts']) {
 hashes[path]=createHash('sha256').update(await readFile(path)).digest('hex');
}
assert.equal(hashes['android/app/build/outputs/apk/debug/app-debug.apk'],hashes['.cache/android-4b-probe-installed.apk']);
await writeFile('reports/android-4b-native-probe-verification.json',JSON.stringify({verified:true,hashes,scope:'One synthetic emulator JNI extraction, schema/evidence and installed app APK equality. No phone, broader accuracy or application model adoption.'},null,2));
console.log('Verified one synthetic emulator extraction and installed APK identity.');
