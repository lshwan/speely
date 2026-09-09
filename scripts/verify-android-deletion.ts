import {readFile,writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {verifyRecordedWebBuildEvidence} from './web-build-evidence';
const sourceReport=process.env.SPEELY_ANDROID_DELETION_REPORT??'reports/android-deletion-eval.json';
const report=JSON.parse(await readFile(sourceReport,'utf8'));
assert.equal(report.results.length,3);assert(report.results.every((row:{passed:boolean})=>row.passed));
assert.equal(report.testedDevice.avd,'Speely_Test_API36_16K_Table');assert.equal(report.testedDevice.sdk,36);assert.equal(report.testedDevice.pageSize,16384);
assert.equal(new Set(report.pids).size,4);await verifyRecordedWebBuildEvidence(report.webBuildEvidence);
const db=new DatabaseSync(report.dbPath,{readOnly:true});
try{
 for(const table of ['users','sessions','groups','members','transactions','transaction_aliases','dashboards','consents','consent_events','pattern_contributions'])assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n,0,table);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM deletion_receipts').get()?.n,1);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
}finally{db.close();}
await writeFile('reports/android-deletion-verification.json',JSON.stringify({passed:true,sourceReport,dbPath:report.dbPath,testedDevice:report.testedDevice,pids:report.pids,verified:['All three native UI flows completed','Four distinct app processes','Current web source matches installed build evidence','Isolated server has no accounts, sessions or transactions and one completion receipt'],scope:'UI runner checks actual SMS reception, encrypted queue before deletion, disabled capture and empty queue after deletion/restart. This verifier independently checks server persistence; no physical device or model accuracy claim.'},null,2)+'\n');
console.log('Android deletion UI evidence and isolated database verified.');
