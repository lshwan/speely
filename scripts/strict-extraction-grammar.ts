// Evaluation-only constraints already required by contracts.ts; never infer missing values.
export function strictExtractionGrammar(grammar:string){
 const fields={amount:'speely-money',time:'speely-time',installments:'speely-installments'};
 let transactions=0;
 const lines=grammar.split('\n').map(line=>{
  if(!line.includes(JSON.stringify('"evidence"')))return line;
  transactions++;
  for(const [field,rule] of Object.entries(fields)){
   const token=JSON.stringify(JSON.stringify(field)),index=line.indexOf(token);
   if(index<0)throw new Error('Missing extraction field');
   const start=index+token.length,rest=line.slice(start);
   if(!/^\s+":"\s+[\w-]+/.test(rest))throw new Error('Unexpected extraction field grammar');
   line=line.slice(0,start)+rest.replace(/^(\s+":"\s+)[\w-]+/,`$1${rule}`);
  }
  return line;
 });
 if(transactions!==1)throw new Error('Expected one transaction rule');
 return lines.join('\n')+'\n'+String.raw`speely-money ::= ([1-9] [0-9]{0,8} | "1000000000" | "null")
speely-time ::= ("\"" ([01] [0-9] | "2" [0-3]) ":" [0-5] [0-9] "\"" | "null")
speely-installments ::= ([1-9] | [1-5] [0-9] | "60" | "null")`;
}
