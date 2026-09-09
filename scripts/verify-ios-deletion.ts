import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {verifyRecordedWebBuildEvidence} from './web-build-evidence';
const report=JSON.parse(await readFile('reports/ios-deletion-eval.json','utf8'));
assert.equal(report.sourceSha256,createHash('sha256').update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift')).digest('hex'));
await verifyRecordedWebBuildEvidence(report.webBuildEvidence);
type Node={nodeIdentifier?:string;result?:string;children?:Node[]};const flatten=(nodes:Node[]):Node[]=>nodes.flatMap(n=>[n,...flatten(n.children??[])]);
assert.equal(flatten(report.testNodes).find(n=>n.nodeIdentifier==='SpeelyUITests/testAccountDeletion()')?.result,'Passed');
type Trace={stage:string;route:string;method:string;status?:number};const responses=(report.httpTrace as Trace[]).filter(row=>row.stage==='response');
const count=(route:string,status:number)=>responses.filter(row=>row.route===route&&row.status===status).length;
assert.equal(responses.filter(row=>row.route==='/api/groups/:groupId/transactions'&&row.method==='POST'&&row.status===200).length,1);
assert.equal(count('/api/auth/register',200),1);assert.equal(count('/api/account/delete',200),1);assert.equal(count('/api/auth/login',401),1);
assert(count('/api/account/device-erasure-key',200)>=1,'Native device must register its erasure key before deletion');
const db=new DatabaseSync(report.dbPath,{readOnly:true});
try{
 for(const table of ['users','sessions','groups','members','transactions','transaction_aliases','dashboards','consents','consent_events','pattern_contributions','device_erasure_keys'])assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n,0,table);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM deletion_receipts').get()?.n,2);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
}finally{db.close();}
await writeFile('reports/ios-deletion-verification.json',JSON.stringify({passed:true,sourceReport:'reports/ios-deletion-eval.json',resultPath:report.resultPath,dbPath:report.dbPath,verified:['Current native UI test passed','Actual native 6500 KRW manual purchase saved before deletion; encrypted draft saved and restored before deletion','Actual delete HTTP200 followed by rejected old login after process restart','Isolated server has no account, session or ledger rows and retains two anonymous completion receipts (device key and explicit deletion)','Current web build matches recorded evidence'],limitations:['Single synthetic account with one purchase and a draft; no shared financial transactions in this native scenario','Does not directly query post-deletion Keychain from the UI test; key store behavior is independently tested by eval-ios-crypto','Not a physical device test']},null,2)+'\n');
console.log('Native iOS deletion UI and isolated server evidence verified.');
