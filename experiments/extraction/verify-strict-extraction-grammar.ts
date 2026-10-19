import {getLlama} from 'node-llama-cpp';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {strictExtractionGrammar} from './strict-extraction-grammar';
import {compactGbnf,extractionGrammarSchema,withoutDateSchema} from '../../domain/extraction/extraction-grammar';
import {parseExtraction} from '../../domain/extraction/extraction';
const llama=await getLlama();let checks=0;
try{
 for(const schema of [extractionGrammarSchema,withoutDateSchema()]){
  const grammar=await llama.createGrammar({grammar:strictExtractionGrammar(compactGbnf((await llama.createGrammarForJsonSchema(schema)).grammar))});
  const accepts=(grammar as unknown as {_testText(text:string):boolean})._testText.bind(grammar);
  const row={issuer:null,merchant:null,amount:null,currency:null,date:null,time:null,kind:null,installments:null,category:'기타',evidence:{issuer:null,merchant:null,amount:null,date:null,time:null,kind:null}};
  const cases:Array<[string,unknown,boolean]>=[['amount',null,true],['amount',1,true],['amount',1000000000,true],['amount',0,false],['amount',-1,false],['amount',1000000001,false],['amount',1.5,false],['time',null,true],['time','00:00',true],['time','23:59',true],['time','',false],['time','24:00',false],['time','12:60',false],['time','1:05',false],['installments',null,true],['installments',1,true],['installments',60,true],['installments',0,false],['installments',61,false]];
  for(const [field,value,expected] of cases){const json=JSON.stringify({transactions:[{...row,[field]:value}]});assert.equal(accepts(json),expected,`${field} ${value}`);if(expected)parseExtraction(json);checks++;}
  const evidence=JSON.stringify({transactions:[{...row,evidence:{...row.evidence,time:'오후 1시'}}]});assert.equal(accepts(evidence),true);checks++;
 }
 await writeFile('reports/strict-extraction-grammar.json',JSON.stringify({checks,passed:true,scope:'GBNF syntax acceptance and current schema positive cases; not model accuracy'})+'\n');console.log({checks,passed:true});
}finally{await llama.dispose();}
