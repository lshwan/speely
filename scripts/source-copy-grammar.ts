// Evaluation candidate for short inputs. This does not identify a merchant or
// parse an issuer format: the model still chooses any contiguous source span.
// The 120-code-unit input bound preserves the existing merchant length limit.
export function sourceCopyMerchantGrammar(grammar:string,raw:string):string{
 if(!raw.length||raw.length>120)throw new Error('Source-copy candidate requires 1–120 input code units');
 const targets=['string-0-120-rule','string-0-200-rule'];
 for(const name of targets){
  const lines=grammar.split('\n').filter(line=>line.startsWith(name+' ::= '));
  if(lines.length!==1)throw new Error('Unexpected merchant grammar structure: '+name);
 }
 if(grammar.includes('source-copy-'))throw new Error('Source-copy grammar already applied');
 // Match JSON-encoded source characters, including quotes, newlines and slashes.
 // Every start position is available; optional suffixes permit every end position.
 const chars=Array.from(raw);
 const rules=chars.map((char,i)=>`source-copy-${i} ::= ${JSON.stringify(JSON.stringify(char).slice(1,-1))}${i+1<chars.length?` source-copy-${i+1}?`:''}`);
 const span=`${JSON.stringify('"')} ( ${chars.map((_,i)=>`source-copy-${i}`).join(' | ')} ) ${JSON.stringify('"')}`;
 const revised=grammar.split('\n').map(line=>targets.some(name=>line.startsWith(name+' ::= '))?line.split(' ::= ')[0]+' ::= '+span:line);
 return [...revised,...rules].join('\n');
}
