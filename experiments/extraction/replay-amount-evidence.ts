import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extractionCases} from '../corpus/extraction';
import {extractionHoldoutCases} from '../corpus/extraction-holdout';
import {parseExtraction,prepareExtractionReview} from '../../shared/extraction/extraction';
const source='reports/local-model-year-gate-20.json';
const bytes=await readFile(source);const historical=JSON.parse(bytes.toString());
const cases=[...extractionCases,...extractionHoldoutCases];const hash=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
if(historical.status!=='completed'||historical.fixturesSha256!==hash(JSON.stringify(cases)))throw Error('Historical fixture mismatch');
const results=[];
for(const test of cases){
 const previous=historical.results.find((r:{id:string})=>r.id===test.id);if(!previous)throw Error('Missing historical output');
 let parsed;try{parsed=typeof previous.output==='string'?parseExtraction(previous.output):parseExtraction(JSON.stringify(previous.output));}catch{results.push({id:test.id,parseable:false});continue;}
 const amounts=parsed.transactions.map((row,index)=>{
  const reviewed=prepareExtractionReview(row,test.raw);
  const previousIssues=previous.evidenceIssues?.[index];
  if(!previousIssues)throw Error('Missing previous field validation');
  const oldAccepted=row.amount!==null&&!previousIssues.some((s:string)=>s.startsWith('amount:'));
  return {oldAccepted,newAccepted:reviewed.amount!==null,newlyHeld:oldAccepted&&reviewed.amount===null,expectedAmountKnown:index===0&&'amount'in test.expected,matchedExpected:index===0&&'amount'in test.expected?row.amount===test.expected.amount:null};
 });
 results.push({id:test.id,parseable:true,amounts});
}
const fields=results.flatMap(r=>r.amounts??[]);const summary={historicalCases:cases.length,parseableCases:results.filter(r=>r.parseable).length,amountFields:fields.length,previousAccepted:fields.filter(r=>r.oldAccepted).length,currentAccepted:fields.filter(r=>r.newAccepted).length,newlyHeld:fields.filter(r=>r.newlyHeld).length,knownCorrectNewlyHeld:fields.filter(r=>r.newlyHeld&&r.matchedExpected===true).length};
await mkdir('reports',{recursive:true});const report={completed:true,scope:'Replay of existing actual desktop 0.6B synthetic outputs; no new inference, no model accuracy or physical device qualification',source,sourceSha256:hash(bytes),validatorSha256:hash(await readFile('shared/extraction/extraction.ts')),fixturesSha256:historical.fixturesSha256,summary,results};await writeFile('reports/amount-evidence-replay.json',JSON.stringify(report,null,2)+'\n');console.log(summary);
