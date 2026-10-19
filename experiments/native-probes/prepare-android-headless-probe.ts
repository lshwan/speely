// Synthetic development probe only; shares an example with the app prompt.
import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extractionPrompt,extractionUserMessage,extractionMaxTokens} from '../../shared/extraction/extraction';
import {extractionOutputGrammar} from '../../shared/extraction/extraction-output-grammar';
const raw='삼성카드 승인 5,000원 KRW 다정카페 2026-08-01 10:20 일시불';
const fixture={raw,messages:[{role:'system',content:extractionPrompt},{role:'user',content:extractionUserMessage(raw)}],grammar:extractionOutputGrammar(raw),maxTokens:extractionMaxTokens,expected:{merchant:'다정카페',amount:5000,date:'2026-08-01'},scope:'Single synthetic development example; native headless runtime proof, not model accuracy qualification'};
await mkdir('.cache',{recursive:true});
const bytes=JSON.stringify(fixture);
await writeFile('.cache/android-headless-fixture.json',bytes);
console.log(JSON.stringify({path:'.cache/android-headless-fixture.json',sha256:createHash('sha256').update(bytes).digest('hex')}));
