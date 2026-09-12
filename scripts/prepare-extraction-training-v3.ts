// Synthetic-only randomized training experiment v3. Never reads private card files.
import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extractionPrompt,extractionUserMessage,parseExtraction,validateEvidence} from '../shared/extraction';
import {extractionCases} from '../tests/fixtures/extraction';
import {extractionHoldoutCases} from '../tests/fixtures/extraction-holdout';
import {extractionNameCases} from '../tests/fixtures/extraction-names';
import {extractionDateCases} from '../tests/fixtures/extraction-dates';
const directory='.cache/extraction-training-v3';
const heldout=new Set([...extractionCases,...extractionHoldoutCases,...extractionNameCases,...extractionDateCases].map(row=>row.raw));
const seen=new Set<string>();const manifests=[];
let state=93021;
const pick=(n:number)=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return Math.floor(state/4294967296*n);};
const merchantTypes=[['식당','식비'],['카페','카페'],['슈퍼마켓','장보기'],['의류점','쇼핑'],['택시','교통'],['아파트관리','주거'],['의원','의료'],['영화관','문화'],['호텔','여행'],['생활센터','기타']] as const;

for(const [split,count,prefix] of [['train',1200,'새봄'],['valid',240,'노을'],['test',240,'아침']] as const){
 const records=[];const categories:Record<string,number>={};const formats:Record<string,number>={},amountDigits:Record<string,number>={},years:Record<string,number>={};
 for(let i=0;i<count;i++){
  const [merchantType,category]=merchantTypes[pick(merchantTypes.length)];
  const merchant=[`${prefix} ${merchantType} ${pick(90)+1}호점`,`${merchantType} ${prefix}${i+1}`,`CAFE ${prefix} ${merchantType}`,`주식회사 ${prefix}${i+1} ${merchantType}`,`${prefix}, ${merchantType}`,`${prefix}${i+1} & ${merchantType}`][pick(6)];
  const dateFormat=pick(5),layout=pick(6),digits=pick(5)+3;
  const issuer=['신한카드','삼성카드','현대카드','KB국민카드','롯데카드','우리카드','하나카드','NH농협카드','BC카드'][pick(9)];
  const amount=10**(digits-1)+pick(9*10**(digits-1)),amountText=(pick(2)?amount.toLocaleString('en-US'):String(amount))+'원';
  const day=String(pick(28)+1).padStart(2,'0'),month=String(pick(12)+1).padStart(2,'0'),year=String(2023+pick(5));
  const date=`${year}-${month}-${day}`,dateText=dateFormat===0?`${month}/${day}`:dateFormat===1?`${year}년 ${Number(month)}월 ${Number(day)}일`:dateFormat===2?`${year}/${month}/${day}`:dateFormat===3?`${year}.${month}.${day}`:date;
  const time=`${String(pick(24)).padStart(2,'0')}:${String(pick(60)).padStart(2,'0')}`;
  const kind=pick(5)===0?'refund':'purchase',kindText=kind==='refund'?'부분취소':'승인';
  const installments=pick(3)===0?3:1,installmentText=installments===1?'일시불':'3개월 할부';
  const layouts=[`${issuer} ${kindText} ${amountText} KRW ${merchant} ${dateText} ${time} ${installmentText}`,`${issuer}\n${merchant}\n${kindText} ${amountText}\n${dateText} ${time}\n${installmentText}`,`${merchant} ${dateText} ${time} ${issuer} ${kindText} ${amountText} ${installmentText}`,`${issuer} ${dateText} ${time}\n${kindText} ${merchant}\n${amountText} ${installmentText}`,`카드: ${issuer}\n가맹점: ${merchant}\n금액: ${amountText}\n${kindText} ${dateText} ${time} ${installmentText}`,`${issuer} ${kindText}\n${dateText} ${time}\n${amountText} ${installmentText}\n${merchant}`];
  let raw=layouts[layout];
  let answer:unknown={transactions:[{issuer,merchant,amount,currency:'KRW',date:dateFormat===0?null:date,time,kind,installments,category,evidence:{issuer,merchant,amount:amountText,date:dateFormat===0?null:dateText,time,kind:kindText}}]};
  if(i%7===0){raw=`${issuer} [광고] ${merchant} ${amountText} 할인 쿠폰 안내`;answer={transactions:[]};}
  if(i%11===0){raw=`${issuer} ${date} 청구대금 ${amountText} 자동이체 납부 완료`;answer={transactions:[]};}
  if(heldout.has(raw)||seen.has(raw))throw Error('Duplicate or evaluation overlap');seen.add(raw);
  const output=JSON.stringify(answer),parsed=parseExtraction(output);
  for(const row of parsed.transactions){const issues=validateEvidence(row,raw).filter(issue=>!(issue==='date:missing'&&row.date===null));if(issues.length)throw Error('Invalid synthetic source evidence');}
  for(const row of parsed.transactions)categories[row.category]=(categories[row.category]??0)+1;
  if(parsed.transactions.length){formats[`${layout}/${dateFormat}`]=(formats[`${layout}/${dateFormat}`]??0)+1;amountDigits[digits]=(amountDigits[digits]??0)+1;years[year]=(years[year]??0)+1;}
  records.push({messages:[{role:'system',content:extractionPrompt},{role:'user',content:extractionUserMessage(raw)},{role:'assistant',content:output}]});
 }
 await mkdir(directory,{recursive:true,mode:0o700});const body=records.map(row=>JSON.stringify(row)).join('\n')+'\n';
 await writeFile(`${directory}/${split}.jsonl`,body,{mode:0o600});
 if(Object.keys(formats).length!==30||Object.keys(categories).length!==10||Object.keys(amountDigits).length!==5||Object.keys(years).length!==5)throw Error(`Missing layout/date combination or category: ${split} ${Object.keys(formats).length}/${Object.keys(categories).length}`);
 manifests.push({split,count:records.length,categories,formats,amountDigits,years,sha256:createHash('sha256').update(body).digest('hex')});
}
await mkdir('reports',{recursive:true});
await writeFile('reports/extraction-training-v3-data.json',JSON.stringify({directory,manifests,uniqueInputs:seen.size,exactEvaluationOverlap:0,scope:'Synthetic v3 corpus, independent 2023-2027 years and 3-7 digit amounts in every split, lexical prefixes separated; shared layout families across splits; no real issuer qualification or independent generalization claim; existing eval files not used as targets'},null,2));
console.log(manifests.map(({split,count})=>({split,count})));
