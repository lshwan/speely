import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';

const report=JSON.parse(await readFile('reports/ios-server-eval.json','utf8'));

type TestNode={nodeIdentifier?:string;result?:string;children?:TestNode[]};

const flatten=(nodes:TestNode[]):TestNode[]=>nodes.flatMap(node=>[node,...flatten(node.children??[])]);

const evidence={
  createdAt:new Date().toISOString(),
  sourceReport:'reports/ios-server-eval.json',
  resultPath:report.resultPath,
  dbPath:report.dbPath
};

try {
  assert.equal(report.sourceSha256,createHash('sha256').update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift')).digest('hex'));
  assert.equal(flatten(report.testNodes).find(node=>node.nodeIdentifier==='SpeelyUITests/testNativeServerModel()')?.result,'Passed');
  const db=new DatabaseSync(report.dbPath,{readOnly:true});

  try{
    const users=db.prepare('SELECT id FROM users WHERE name=?').all('iOS Server Tester');
    assert.equal(users.length,1);

    const dashboards=db.prepare('SELECT payload FROM dashboards WHERE user_id=?').all(String(users[0].id));
    assert.equal(dashboards.length,1);

    const doc=JSON.parse(String(dashboards[0].payload));
    assert.equal(doc.theme,'peach');
    assert.equal(doc.widgets.length,6);

    const query=doc.widgets.at(-1).query;

    assert.equal(query.period,'this-month');
    assert.equal(query.ownerId,null);
    assert.equal(query.consumerId,users[0].id);

    assert.equal(query.groupCategoryId??null,null);
    assert.equal(query.payerId??null,null);
    assert.equal(query.category,null);
    assert.equal(query.merchant,null);

    const transactions=db.prepare('SELECT payload FROM transactions').all();
    assert.equal(transactions.length,1);

    assert.equal(JSON.parse(String(transactions[0].payload)).amount,6500);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sessions').get()!.count,0);

    await writeFile('reports/ios-server-persistence.json',JSON.stringify({
      createdAt:new Date().toISOString(),
      sourceReport:'reports/ios-server-eval.json',
      resultPath:report.resultPath,
      passed:true,
      verified:['theme peach','6 widgets','last query this-month/own consumer/all recorders/no category/no merchant','one 6500 expense','logout removed session']
    },null,2)+'\n');

    console.log('iOS server-model persistence verification passed.');
  }finally{
    db.close();
  }

} catch(error) {
  await writeFile('reports/ios-server-persistence.json',JSON.stringify({...evidence,passed:false,error:String(error)},null,2)+'\n');
  throw error;
}
