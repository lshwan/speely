import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
const evidence:Record<string,unknown>={createdAt:new Date().toISOString(),sourceReport:'reports/ios-refresh-eval.json'};
try{
  const report=JSON.parse(await readFile('reports/ios-refresh-eval.json','utf8'));Object.assign(evidence,{resultPath:report.resultPath,dbPath:report.dbPath});
  type Node={nodeIdentifier?:string;result?:string;children?:Node[]};const flatten=(nodes:Node[]):Node[]=>nodes.flatMap(node=>[node,...flatten(node.children??[])]);
  assert.equal(report.sourceSha256,createHash('sha256').update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift')).digest('hex'));
  assert.equal(flatten(report.testNodes).find(n=>n.nodeIdentifier==='SpeelyUITests/testImportRefreshRecovery()')?.result,'Passed');
  const db=new DatabaseSync(report.dbPath,{readOnly:true});
  try{
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users WHERE name=?').get('iOS Refresh Tester')!.count,1);
    assert.equal(report.transportFault.failedReads,1);assert.equal(report.transportFault.importWrites,1);
    const rows=db.prepare('SELECT payload FROM transactions').all().map(row=>JSON.parse(String(row.payload)));assert.equal(rows.length,1);
    assert.equal(rows[0].merchant,'IOS REFRESH CAFE');assert.equal(rows[0].amount,7300);
    await writeFile('reports/ios-refresh-persistence.json',JSON.stringify({...evidence,passed:true,verified:['one committed import and one forced read failure','native read-only retry and restart','one exact 7300 expense persisted']},null,2)+'\n');
    console.log('iOS read-only refresh recovery verification passed.');
  }finally{db.close();}
}catch(error){await writeFile('reports/ios-refresh-persistence.json',JSON.stringify({...evidence,passed:false,error:String(error)},null,2)+'\n');throw error;}
