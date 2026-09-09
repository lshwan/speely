import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const exec=promisify(execFile);
if(process.platform!=='darwin')throw new Error('This validation requires macOS and Xcode.');
await mkdir('.cache',{recursive:true});await mkdir('reports',{recursive:true});
await exec(process.env.SPEELY_RUBY??'ruby',['scripts/setup-ios-crypto-tests.rb']);
const devices=JSON.parse((await exec('xcrun',['simctl','list','devices','available','--json'])).stdout).devices;
const device=(Object.values(devices).flat() as {name:string;udid:string;state:string}[]).find(d=>d.name==='Speely_Test_iOS18');
if(!device)throw new Error('Create the dedicated Speely_Test_iOS18 simulator using the documented iOS setup first.');
const bootedHere=device.state!=='Booted';
const sources=['ios/App/App/NativeOutboxKeyStore.swift','ios/App/App/NativeModelFilesPlugin.swift','ios/App/SpeelyCryptoTests/SpeelyCryptoTests.swift','ios/App/App.xcodeproj/project.pbxproj','scripts/setup-ios-crypto-tests.rb'];
const hashes=async()=>Object.fromEntries(await Promise.all(sources.map(async path=>[path,createHash('sha256').update(await readFile(path)).digest('hex')])));
const before=await hashes(),runId=Date.now(),resultPath=`.cache/ios-crypto-${runId}.xcresult`,logPath=`.cache/ios-crypto-${runId}.log`;
try{
 if(bootedHere)await exec('xcrun',['simctl','boot',device.udid]);
 await exec('xcrun',['simctl','bootstatus',device.udid,'-b']);
 console.log(`Running native Keychain validation on ${device.name}; result: ${resultPath}`);
 let failure:unknown;
 try{const result=await exec('xcodebuild',['-workspace','ios/App/App.xcworkspace','-scheme','SpeelyCryptoTests','-destination',`platform=iOS Simulator,id=${device.udid}`,'-configuration','Debug','-parallel-testing-enabled','NO','-derivedDataPath','.cache/ios-build','-resultBundlePath',resultPath,'CODE_SIGNING_ALLOWED=YES','CODE_SIGN_IDENTITY=-','CODE_SIGN_STYLE=Manual','test'],{maxBuffer:32*1024*1024});await writeFile(logPath,result.stdout+result.stderr);}
 catch(error){failure=error;const output=error as {stdout?:string;stderr?:string};await writeFile(logPath,(output.stdout??'')+(output.stderr??''));}
 const summary=JSON.parse((await exec('xcrun',['xcresulttool','get','test-results','summary','--path',resultPath])).stdout);
 const tree=JSON.parse((await exec('xcrun',['xcresulttool','get','test-results','tests','--path',resultPath])).stdout);
 const after=await hashes();
 await writeFile('reports/ios-key-erasure-validation.json',JSON.stringify({resultPath,logPath,summary,tree,before,after,provenance:'Synthetic random accounts; actual simulator Keychain; production key-store source compiled into app-hosted XCTest. Does not exercise the Capacitor bridge or full account-deletion UI.'},null,2)+'\n');
 if(failure)throw failure;
 assert.deepEqual(after,before);assert.equal(summary.passedTests,1);assert.equal(summary.failedTests,0);assert.equal(summary.skippedTests,0);
 type Node={nodeIdentifier?:string;result?:string;children?:Node[]};const flatten=(nodes:Node[]):Node[]=>nodes.flatMap(n=>[n,...flatten(n.children??[])]);
 assert.equal(flatten(tree.testNodes).find(n=>n.nodeIdentifier==='SpeelyCryptoTests/testKeyErasurePreservesOtherAccountAndPreventsRecreation()')?.result,'Passed');
 console.log('Native Keychain erasure passed; source hashes unchanged.');
}finally{if(bootedHere)await exec('xcrun',['simctl','shutdown',device.udid]);}
