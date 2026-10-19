import {readFile,writeFile,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {verifyRecordedWebBuildEvidence} from '../../build/web-build-evidence';

const output='reports/ios-missing-year-verification.json';

await writeFile(output,JSON.stringify({passed:false,status:'running'})+'\n');

try{
  const report=JSON.parse(await readFile('reports/ios-missing-year-eval.json','utf8'));
  type Node={nodeIdentifier?:string;result?:string;children?:Node[]};
  const flatten=(nodes:Node[]):Node[]=>nodes.flatMap(node=>[node,...flatten(node.children??[])]);
  assert.equal(flatten(report.testNodes).find(node=>node.nodeIdentifier==='SpeelyUITests/testNativeMissingYear()')?.result,'Passed');
  assert.equal(report.sourceSha256,createHash('sha256').update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift')).digest('hex'));
  await verifyRecordedWebBuildEvidence(report.webBuildEvidence);
  const db=new DatabaseSync(report.dbPath,{readOnly:true});

  try{
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE name=?').get('iOS Missing Year Tester')?.n,1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transactions').get()?.n,0);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{
    db.close();
  }

  const inventory=JSON.parse(execFileSync('xcrun',['simctl','list','devices','available','--json'],{encoding:'utf8'}));

  const device=(Object.values(inventory.devices).flat() as {name:string;udid:string}[]).find(d=>d.name==='Speely_Test_iOS18');
  assert.ok(device);

  const container=execFileSync('xcrun',['simctl','get_app_container',device.udid,'app.speely.diary','data'],{encoding:'utf8'}).trim();
  const path=resolve(container,'Library/Application Support/SpeelyModels/extractor-v1.gguf');
  assert.equal((await stat(path)).size,639446688);

  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path))hash.update(chunk);

  const modelSha256=hash.digest('hex');
  assert.equal(modelSha256,'9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031');

  await writeFile(output,JSON.stringify({
    passed:true,
    createdAt:new Date().toISOString(),
    resultPath:report.resultPath,
    dbPath:report.dbPath,
    modelSha256,
    verified:['current XCTest and web sources','native model file hash','review date empty; merchant and amount retained; submit stays in review','no persisted transaction; foreign keys valid'],
    scope:'Synthetic iOS simulator test; native raw output not independently captured; not physical device or issuer qualification'
  },null,2)+'\n');

  console.log('iOS missing-year review and zero-write verification passed');
}catch(error){
  await writeFile(output,JSON.stringify({passed:false,error:String(error)})+'\n');
  throw error;
}
