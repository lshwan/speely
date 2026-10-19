// Current app messages/grammar on fixed synthetic probes; not issuer qualification.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extractionPrompt,extractionUserMessage,extractionMaxTokens} from '../../domain/extraction/extraction';
import {extractionOutputGrammar} from '../../domain/extraction/extraction-output-grammar';
import {extractionCases} from '../corpus/extraction';
import {extractionHoldoutCases} from '../corpus/extraction-holdout';
const destination=process.argv[2];if(!destination)throw Error('Provide a new fixture output path');
const paths=['experiments/native-probes/prepare-native-candidate-suite.ts','android/app/src/androidTest/java/app/speely/diary/NativeCandidateSuiteTest.java','android/app/src/main/java/app/speely/diary/NativeInference.java','domain/extraction/extraction.ts','domain/extraction/extraction-year.ts','domain/contracts.ts','domain/extraction/extraction-output-grammar.ts','experiments/corpus/extraction.ts','experiments/corpus/extraction-holdout.ts','package-lock.json'];
const hashes=Object.fromEntries(await Promise.all(paths.map(async path=>[path,createHash('sha256').update(await readFile(path)).digest('hex')])));
const cases=[...extractionCases,...extractionHoldoutCases].map(test=>({id:test.id,raw:test.raw,expected:test.expected,messages:[{role:'system',content:extractionPrompt},{role:'user',content:extractionUserMessage(test.raw)}],grammar:extractionOutputGrammar(test.raw),maxTokens:extractionMaxTokens}));
await writeFile(destination,JSON.stringify({protocol:'android-candidate-suite-v1',hashes,cases,scope:'Existing synthetic diagnostic cases using app messages/grammar. No real issuer qualification.'},null,2)+'\n',{flag:'wx'});
console.log(`Prepared ${cases.length} synthetic cases`);
