import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';

const evidence:Record<string,unknown>={createdAt:new Date().toISOString(),sourceReport:'reports/ios-eval.json'};

try{
  const report=JSON.parse(await readFile('reports/ios-eval.json','utf8'));
  Object.assign(evidence,{resultPath:report.resultPath,dbPath:report.dbPath});

  type Node={nodeIdentifier?:string;result?:string;children?:Node[]};
  const flatten=(nodes:Node[]):Node[]=>nodes.flatMap(node=>[node,...flatten(node.children??[])]);

  assert.equal(report.sourceSha256,createHash('sha256').update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift')).digest('hex'));
  assert.equal(flatten(report.testNodes).find(n=>n.nodeIdentifier==='SpeelyUITests/testAccountManualAndLocalModel()')?.result,'Passed');
  const db=new DatabaseSync(report.dbPath,{readOnly:true});

  try{
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users WHERE name=?').get('iOS Tester')!.count,1);

    const usage=db.prepare('SELECT reserved_bytes,requests FROM model_download_usage').all();
    assert.equal(usage.length,1);

    assert.equal(usage[0].reserved_bytes,639446688);
    assert.equal(usage[0].requests,1);

    const rows=db.prepare('SELECT payload FROM transactions').all().map(row=>JSON.parse(String(row.payload)));
    assert.equal(rows.length,2);

    assert.equal(rows.find(row=>row.merchant==='IOSMODELCAFE')?.amount,9000);
    assert.equal(rows.find(row=>row.merchant==='IOS TEST CAFE')?.amount,6500);

    await writeFile('reports/ios-download-persistence.json',JSON.stringify({
      ...evidence,
      passed:true,
      verified:['one full model download reserved','native actual LLM synthetic extraction','manual 6500 and extracted 9000 persisted']
    },null,2)+'\n');

    console.log('iOS fresh model download and persistence verification passed.');
  }finally{
    db.close();
  }
}catch(error){
  await writeFile('reports/ios-download-persistence.json',JSON.stringify({...evidence,passed:false,error:String(error)},null,2)+'\n');
  throw error;
}
