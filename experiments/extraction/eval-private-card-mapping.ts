// Local-only current column-selection evaluation; never publish private cell values.
import {readFile,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {getLlama,LlamaChatSession,QwenChatWrapper,ChatMLChatWrapper} from 'node-llama-cpp';
import {tableMappingPrompt,tableMappingGrammar,tableMappingSchema,validateTableMapping} from '../../domain/extraction/table-mapping';
import {extractionUserMessage} from '../../domain/extraction/extraction';
import {readImportTable,suggestTableHeader,previewTableRows,confirmedTableExtraction} from '../../domain/extraction/table-import';
const wrapper=process.env.SPEELY_PRIVATE_MAPPING_WRAPPER??'qwen-discourage';
if(!['qwen-discourage','chatml'].includes(wrapper))throw new Error('Unknown mapping wrapper');
const definitions=[{id:'sample-a',header:2,expected:{merchantColumn:9,amountColumn:11,dateColumn:1}},{id:'sample-b',header:28,expected:{merchantColumn:2,amountColumn:3,dateColumn:1}}];
const privateTables=new Map<string,string[][]>();
const cases=await Promise.all(definitions.map(async d=>{const cells=JSON.parse(await readFile(`.cache/private-card-samples/${d.id}-cells.json`,'utf8')) as string[][];privateTables.set(d.id,cells);return {...d,headers:cells[d.header]};}));
cases.push({id:'billing-only',header:0,headers:['청구금액','납부일','계좌번호'],expected:{merchantColumn:0,amountColumn:0,dateColumn:0}},{id:'duplicate-amount',header:0,headers:['가맹점명','이용금액','이용금액','거래일자'],expected:{merchantColumn:1,amountColumn:0,dateColumn:4}});
const models=[{id:'default',path:'.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf'},{id:'multitask',path:'.models/multitask-lora-v1-600-q8.gguf'}];
const sources=['experiments/extraction/eval-private-card-mapping.ts','domain/extraction/table-mapping.ts','domain/extraction/table-import.ts','domain/extraction/csv-framing.ts','domain/extraction/capture-reader.ts','domain/contracts.ts','domain/extraction/extraction.ts','package-lock.json',...definitions.map(d=>`.cache/private-card-samples/${d.id}-cells.json`),...models.map(m=>m.path)];
const fingerprints=async()=>Object.fromEntries(await Promise.all(sources.map(async path=>{const h=createHash('sha256');for await(const chunk of createReadStream(path))h.update(chunk);return [path,h.digest('hex')];})));
const before=await fingerprints(),results:Record<string,unknown>[]=[];
const path=process.env.SPEELY_PRIVATE_MAPPING_REPORT??`reports/private-mapping-${Date.now()}.json`;
const report={status:'running',wrapper,scope:'Two previously selected real statement headers plus two synthetic negative controls; actual local desktop models. Real cases additionally compare all eligible source rows against independently specified reference columns through the production preview/confirmation functions. Header selection, year 2026, issuer and transaction kind remain user-confirmed; no account writes, external API, mobile or issuer qualification.',sourceSha256:before,changed:[] as string[],results};
await writeFile(path,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
const llama=await getLlama();
try{
 const grammar=await llama.createGrammar({grammar:tableMappingGrammar});
 for(const candidate of models){const model=await llama.loadModel({modelPath:candidate.path});
 try{for(const test of cases){
  const context=await model.createContext({contextSize:4096,sequences:1});
  const session=new LlamaChatSession({contextSequence:context.getSequence(),systemPrompt:tableMappingPrompt,chatWrapper:wrapper==='chatml'?new ChatMLChatWrapper():new QwenChatWrapper({thoughts:'discourage'})});
  const raw=test.headers.map((label,index)=>label?`${index+1}: ${String(label).replace(/\s+/g,' ')}`:'').filter(Boolean).join('\n');
  const started=Date.now();
  try{
   const output=await session.prompt(extractionUserMessage(raw),{grammar,temperature:0,maxTokens:150,budgets:{thoughtTokens:0},signal:AbortSignal.timeout(120000)});
   const mapping=tableMappingSchema.parse(JSON.parse(output));
   let validation='accepted';try{if(!validateTableMapping(mapping,test.headers))validation='not-importable';}catch{validation='rejected';}
   let fullTable:Record<string,unknown>|undefined;
   const cells=privateTables.get(test.id);
   if(cells&&validation==='accepted'){
    const csv=cells.map(row=>row.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\n');
    // Independent reference uses pre-reviewed column positions, never model output.
    const expected=cells.flatMap((row,index)=>{
     if(index<=test.header)return [];
     const merchant=String(row[test.expected.merchantColumn-1]??'').trim(),amount=String(row[test.expected.amountColumn-1]??'').trim(),date=String(row[test.expected.dateColumn-1]??'').trim();
     if(!merchant||!/^\d{1,4}[./-]\d{1,2}(?:[./-]\d{1,2})?\.?$/.test(date)||! /^-?[\d,]+$/.test(amount))return [];
     const parts=date.replace(/\.$/,'').split(/[./-]/);if(parts.length===2)parts.unshift('2026');
     return [{rowIndex:index,merchant,amount:Math.abs(Number(amount.replaceAll(',',''))),date:parts.map((v,i)=>i?v.padStart(2,'0'):v).join('-'),negative:amount.startsWith('-')}];
    });
    if(expected.length!==(test.id==='sample-a'?84:60))throw new Error('Private reference row count changed');
    const table=readImportTable(csv),preview=previewTableRows(csv,test.header,mapping,'2026').filter(row=>!row.reason);
    const actual=preview.map(({rowIndex,merchant,amount,date,negative})=>({rowIndex,merchant,amount,date,negative}));
    const confirmed=[false,true].flatMap(negative=>{
     const selected=preview.filter(row=>row.negative===negative).map(row=>row.rowIndex);
     return selected.length?confirmedTableExtraction(csv,test.header,mapping,'2026',selected,{issuer:'평가용 미확인',kind:negative?'refund':'purchase',installments:1}):[];
    });
    const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
    const sourceRows=confirmed.map(row=>({rowIndex:row.sectionIndex-1,merchant:row.merchant,amount:row.amount,date:row.date,negative:row.kind==='refund'})).sort((a,b)=>a.rowIndex-b.rowIndex);
    fullTable={suggestedHeaderMatches:suggestTableHeader(table)===test.header,expectedRows:expected.length,previewRows:preview.length,confirmedRows:confirmed.length,previewMatches:same(actual,expected),confirmedMatches:same(sourceRows,expected)};
   }
   results.push({model:candidate.id,sample:test.id,mapping,expected:test.expected,correct:Object.entries(test.expected).every(([k,v])=>mapping[k as keyof typeof mapping]===v),validation,...(fullTable?{fullTable}:{}),elapsedMs:Date.now()-started});
  }catch(e){results.push({model:candidate.id,sample:test.id,errorType:e instanceof Error?e.name:'unknown'});}
  finally{session.dispose({disposeSequence:true});await context.dispose();await writeFile(path,JSON.stringify(report,null,2)+'\n');console.log(results.at(-1));}
 }}finally{await model.dispose();}}
 const after=await fingerprints();report.changed=sources.filter(p=>before[p]!==after[p]);if(report.changed.length)throw new Error('Inputs changed');report.status='completed';
}catch(e){report.status='failed';process.exitCode=1;console.error(e instanceof Error?e.name:'unknown');}finally{await llama.dispose();await writeFile(path,JSON.stringify(report,null,2)+'\n');}
