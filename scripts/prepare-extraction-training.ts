// Synthetic-only training experiment. Never reads private card files.
import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extractionPrompt,extractionUserMessage,parseExtraction,validateEvidence} from '../shared/extraction';
import {extractionCases} from '../tests/fixtures/extraction';
import {extractionHoldoutCases} from '../tests/fixtures/extraction-holdout';
import {extractionNameCases} from '../tests/fixtures/extraction-names';
import {extractionDateCases} from '../tests/fixtures/extraction-dates';
const directory='.cache/extraction-training-v1';
const heldout=new Set([...extractionCases,...extractionHoldoutCases,...extractionNameCases,...extractionDateCases].map(row=>row.raw));
const seen=new Set<string>();const manifests=[];
for(const [split,count,prefix] of [['train',320,'새봄'],['valid',64,'노을'],['test',64,'아침']] as const){
 const records=[];
 for(let i=0;i<count;i++){
  const merchant=`${prefix}${i+1} ${['책방','CAFE 모퉁이','빵과, 차','생활상점'][i%4]}`;
  const issuer=['신한카드','삼성카드','현대카드','KB국민카드','롯데카드','우리카드','하나카드','NH농협카드','BC카드'][i%9];
  const amount=1100+i*137+(split==='train'?0:split==='valid'?100000:200000),amountText=amount.toLocaleString('en-US')+'원';
  const day=String(i%27+1).padStart(2,'0'),month=String(i%11+1).padStart(2,'0');
  const date=`2025-${month}-${day}`,dateText=i%4===0?`${month}/${day}`:i%4===1?`2025년 ${Number(month)}월 ${Number(day)}일`:i%4===2?`2025/${month}/${day}`:date;
  const time=`${String(i%24).padStart(2,'0')}:${String(i%60).padStart(2,'0')}`;
  const kind=i%5===0?'refund':'purchase',kindText=kind==='refund'?'부분취소':'승인';
  const installments=i%3===0?3:1,installmentText=installments===1?'일시불':'3개월 할부';
  const layouts=[`${issuer} ${kindText} ${amountText} KRW ${merchant} ${dateText} ${time} ${installmentText}`,`${issuer}\n${merchant}\n${kindText} ${amountText}\n${dateText} ${time}\n${installmentText}`,`${merchant} ${dateText} ${time} ${issuer} ${kindText} ${amountText} ${installmentText}`,`${issuer} ${dateText} ${time}\n${kindText} ${merchant}\n${amountText} ${installmentText}`];
  let raw=layouts[i%layouts.length];
  let answer:unknown={transactions:[{issuer,merchant,amount,currency:'KRW',date:i%4===0?null:date,time,kind,installments,category:'기타',evidence:{issuer,merchant,amount:amountText,date:i%4===0?null:dateText,time,kind:kindText}}]};
  if(i%7===0){raw=`${issuer} [광고] ${merchant} ${amountText} 할인 쿠폰 안내`;answer={transactions:[]};}
  if(i%11===0){raw=`${issuer} ${date} 청구대금 ${amountText} 자동이체 납부 완료`;answer={transactions:[]};}
  if(heldout.has(raw)||seen.has(raw))throw Error('Duplicate or evaluation overlap');seen.add(raw);
  const output=JSON.stringify(answer),parsed=parseExtraction(output);
  for(const row of parsed.transactions){const issues=validateEvidence(row,raw).filter(issue=>!(issue==='date:missing'&&row.date===null));if(issues.length)throw Error('Invalid synthetic source evidence');}
  records.push({messages:[{role:'system',content:extractionPrompt},{role:'user',content:extractionUserMessage(raw)},{role:'assistant',content:output}]});
 }
 await mkdir(directory,{recursive:true,mode:0o700});const body=records.map(row=>JSON.stringify(row)).join('\n')+'\n';
 await writeFile(`${directory}/${split}.jsonl`,body,{mode:0o600});
 manifests.push({split,count:records.length,sha256:createHash('sha256').update(body).digest('hex')});
}
await mkdir('reports',{recursive:true});
await writeFile('reports/extraction-training-data.json',JSON.stringify({directory,manifests,uniqueInputs:seen.size,exactEvaluationOverlap:0,scope:'Synthetic smoke corpus, shared layout families across splits; no real issuer qualification or independent generalization claim; existing eval files not used as targets'},null,2));
console.log(manifests.map(({split,count})=>({split,count})));
