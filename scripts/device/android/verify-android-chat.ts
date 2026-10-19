import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {verifyRecordedWebBuildEvidence} from '../../build/web-build-evidence';

const sourceReport=process.env.SPEELY_ANDROID_CHAT_REPORT??'reports/android-chat-eval.json';

const report=JSON.parse(await readFile(sourceReport,'utf8'));

assert.equal(report.results.length,3);

assert.ok(report.results.every((r:{passed:boolean})=>r.passed));

const webSource=await verifyRecordedWebBuildEvidence(report.webBuildEvidence);

const db=new DatabaseSync(report.dbPath,{readOnly:true});

try{
  const users=db.prepare('SELECT id FROM users').all();
  assert.equal(users.length,1);

  const dashboards=db.prepare('SELECT * FROM dashboards').all();
  assert.equal(dashboards.length,1);

  const saved=dashboards[0];
  assert.equal(saved.user_id,users[0].id);

  const doc=JSON.parse(String(saved.payload));
  assert.equal(doc.widgets.length,7);
  assert.equal(doc.theme,'peach');
  assert.equal(doc.font,'hand');

  for(const [key,value] of Object.entries({kind:'note',title:'작은 약속',content:'이번 주는 집밥 두 번',width:'half',color:'#E8DFF5',rotation:-3}))
    assert.equal(doc.widgets[5][key],value,key);

  const query=doc.widgets[6].query;

  for(const [key,value] of Object.entries({period:'this-month',ownerId:null,payerId:null,consumerId:users[0].id,category:'카페',merchant:null}))
    assert.equal(query[key],value,key);

  assert.equal(query.groupCategoryId??null,null);

  const transactions=db.prepare('SELECT * FROM transactions').all();
  assert.equal(transactions.length,1);

  assert.equal(transactions[0].owner_id,users[0].id);
  assert.equal(transactions[0].group_id,saved.group_id);

  const row=JSON.parse(String(transactions[0].payload));
  assert.equal(row.amount,5500);
  assert.equal(row.category,'카페');
  assert.equal(row.kind,'purchase');
  assert.equal(row.consumerId,users[0].id);

  await writeFile('reports/android-diary-chat-persistence.json',JSON.stringify({
    sourceReport,
    dbPath:report.dbPath,
    webSource,
    verifiedAt:new Date().toISOString(),
    widgets:7,
    exactNoteChecked:true,
    queryChecked:true,
    ownershipChecked:true,
    transactions:1,
    netAmount:5500,
    scope:'Independent saved SQLite fields for synthetic Android actual-model UI run; not physical device or arbitrary prompt accuracy'
  },null,2)+'\n');

  console.log('Saved note, query, ownership and 5500 purchase independently verified.');
}finally{
  db.close();
}
