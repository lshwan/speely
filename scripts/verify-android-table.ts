import {verifyRecordedWebBuildEvidence} from './web-build-evidence';
import {decodeWorkbookText} from '../shared/workbook-text';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const sourceReport=process.env.SPEELY_ANDROID_TABLE_REPORT??'reports/android-table-eval.json';
const report=JSON.parse(await readFile(sourceReport,'utf8'));
const webSource=await verifyRecordedWebBuildEvidence(report.webBuildEvidence);
const cancellation=process.env.SPEELY_ANDROID_TABLE_CANCEL==='1';
const tableDraft=process.env.SPEELY_ANDROID_TABLE_DRAFT==='1';
assert.ok(!(tableDraft&&cancellation));
assert.equal(report.results.length,cancellation||tableDraft?4:3);
if(tableDraft){assert.equal(report.tableDraft,true);assert.equal(report.transactionRow,102);assert.equal(report.results.filter((row:{flow:string})=>row.flow.startsWith('native encrypted draft beyond source row 100')).length,1);}
if(cancellation)assert.equal(report.results.filter((row:{flow:string})=>row.flow.startsWith('actual native category cancellation')).length,1);assert.ok(report.results.every((row:{passed:boolean})=>row.passed));
assert.equal(new Set(report.connectedPids).size,tableDraft?3:2);
assert.equal(report.testedDevice.sdk,36);assert.equal(report.testedDevice.pageSize,16384);
assert.match(report.fixture.name,/^speely-synthetic-\d+\.xlsx$/);
const bytes=await readFile(`.cache/${report.fixture.name}`);
const hash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
assert.equal(hash(bytes),report.fixture.sha256);
const raw=decodeWorkbookText(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
assert.equal(hash(raw),report.fixture.sourceTextSha256);
const sourceDigest=hash(`file:${raw.replaceAll('\r\n','\n').trim()}`);
assert.equal(report.modelHash,'9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031');
const db=new DatabaseSync(report.dbPath,{readOnly:true});
try{
 const users=db.prepare('SELECT id FROM users WHERE name=?').all('Android Table Tester');assert.equal(users.length,1);
 const records=db.prepare('SELECT owner_id,payload FROM transactions').all();assert.equal(records.length,1);
 assert.equal(records[0].owner_id,users[0].id);const row=JSON.parse(String(records[0].payload));
 for(const [key,value] of Object.entries({merchant:'다정 커피전문점',category:'카페',classification:'suggested',amount:3000,time:null,date:report.fixture.date,currency:'KRW',kind:'purchase',source:'file',issuer:'시험카드',payerId:null,consumerId:null,sourceKey:hash(`speely-import-v1:${sourceDigest}:table-row-${tableDraft?102:2}`)}))assert.equal(row[key],value,key);
 assert.equal(row.raw,undefined);assert.equal(row.sourceExcerpt,undefined);
}finally{db.close();}
await writeFile(tableDraft?'reports/android-table-draft-persistence.json':cancellation?'reports/android-table-category-cancel-persistence.json':'reports/android-table-persistence.json',JSON.stringify({passed:true,sourceReport,webSource,verifiedAt:new Date().toISOString(),dbPath:report.dbPath,fixtureSha256:hash(bytes),rows:1,netAmount:3000,ownerChecked:true,sourceKeysChecked:true,rawFieldsAbsent:true,scope:'Independent fixture bytes, decoder and SQLite verification following actual Android native model plus explicit user correction. Installed model hash and app restart are recorded by the runner. Not autonomous extraction, real issuer or physical device qualification.'},null,2)+'\n');
console.log('Android XLSX bytes, SQLite ownership, source key, fields and 3000 total verified.');
