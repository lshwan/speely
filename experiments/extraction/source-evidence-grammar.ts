// Short-input experiment: the model chooses a contiguous source span for
// amount/date/kind evidence. No issuer/date parser or value repair is used.
export function sourceEvidenceGrammar(grammar:string,raw:string):string{
 if(!raw.length||raw.length>512)throw Error('Evidence-copy probe requires 1–512 input code units');
 const target='string-0-60-rule';
 if(grammar.split('\n').filter(line=>line.startsWith(target+' ::= ')).length!==1)throw Error('Unknown evidence grammar structure');
 if(grammar.includes('evidence-copy-'))throw Error('Evidence-copy grammar already applied');
 const chars=Array.from(raw);
 const rules=chars.map((char,i)=>`evidence-copy-${i} ::= ${JSON.stringify(JSON.stringify(char).slice(1,-1))}${i+1<chars.length?` evidence-copy-${i+1}?`:''}`);
 const span=`${JSON.stringify('"')} ( ${chars.map((_,i)=>`evidence-copy-${i}`).join(' | ')} ) ${JSON.stringify('"')}`;
 // This span grammar does not enforce the original 60-character limit.
 // parseExtraction must still reject overlength evidence after generation.
 return [...grammar.split('\n').map(line=>line.startsWith(target+' ::= ')?`${target} ::= ${span}`:line),...rules].join('\n');
}
