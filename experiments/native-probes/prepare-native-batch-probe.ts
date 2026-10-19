import {mkdir,writeFile} from 'node:fs/promises';
import {tableCategoryPrompt,tableCategoryGrammar} from '../../shared/extraction/table-category';
import {extractionUserMessage} from '../../shared/extraction/extraction';
await mkdir('.cache',{recursive:true});
const examples=[['산책 커피숍','카페'],['시내버스 운임','교통'],['봄날 국수집','식비']];
await writeFile('.cache/native-batch-fixture.json',JSON.stringify({system:tableCategoryPrompt,grammar:tableCategoryGrammar,rows:examples.map(([merchant,expected])=>({user:extractionUserMessage(JSON.stringify({merchant})),expected})),scope:'Synthetic prompt examples; runtime/reuse isolation test, not held-out accuracy evaluation'}));
