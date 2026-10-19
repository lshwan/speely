import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import {writeExtractionGrammar} from './generate-grammar';

await writeExtractionGrammar();

await mkdir('public/wasm',{recursive:true});

await copyFile('node_modules/@wllama/wllama/esm/wasm/wllama.wasm','public/wasm/wllama.wasm');

import {extractionPrompt,extractionMaxTokens,extractionUserMessage} from '../../domain/extraction/extraction';

await mkdir('public/native',{recursive:true});

await writeFile('public/native/extraction.json',JSON.stringify({
  ...JSON.parse(await readFile('domain/generated/extraction-grammar.json','utf8')),
  system:extractionPrompt,
  maxTokens:extractionMaxTokens,
  userSuffix:extractionUserMessage('')
}));
