// Synthetic probes through the installed Android inference path; no ledger writes.
import {chromium} from '@playwright/test';
import {readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {extractionCases} from '../../../experiments/corpus/extraction';
import {extractionPrompt,extractionUserMessage,extractionMaxTokens,parseExtraction,validateEvidence} from '../../../domain/extraction/extraction';
import {extractionOutputGrammar} from '../../../domain/extraction/extraction-output-grammar';

const serial=process.env.SPEELY_ANDROID_SERIAL;

if(!serial)throw Error('SPEELY_ANDROID_SERIAL is required');

const sha=(value:string)=>createHash('sha256').update(value).digest('hex');

const modelHash=()=>execFileSync('adb',['-s',serial,'shell','run-as','app.speely.diary','sha256sum','files/speely-models/extractor-v1.gguf'],{encoding:'utf8'}).trim().split(/\s/)[0];

const sources=['scripts/device/android/eval-android-extraction.ts','experiments/corpus/extraction.ts','domain/extraction/extraction.ts','domain/extraction/extraction-year.ts','domain/contracts.ts','domain/generated/extraction-grammar.json','domain/extraction/extraction-output-grammar.ts','android/app/src/main/java/app/speely/diary/NativeInference.java'];

const fingerprint=async()=>Object.fromEntries(await Promise.all(sources.map(async path=>[path,sha(await readFile(path,'utf8'))])));

const before=await fingerprint();

const report={
  status:'running',
  startedAt:new Date().toISOString(),
  sourceSha256:before,
  modelSha256:modelHash(),
  results:[] as Record<string,unknown>[],
  changed:[] as string[],
  previewUnchanged:false,
  scope:'Synthetic contract probes through installed physical Android NativeInference. No live SMS receipt, UI extraction button, external API, ledger write or real issuer qualification. Exit 0 means evaluation completed, not all cases accurate.'
};

const path=process.env.SPEELY_ANDROID_EXTRACTION_REPORT??`reports/android-extraction-${Date.now()}.json`;

await writeFile(path,JSON.stringify(report,null,2)+'\n',{flag:'wx'});

const browser=await chromium.connectOverCDP(process.env.SPEELY_ANDROID_CDP??'http://127.0.0.1:9227');

try{
  const page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://localhost'));
  if(!page)throw Error('Native app missing');

  const snapshot=async()=>sha(await page.evaluate(()=>JSON.stringify({
    raw:document.querySelector('textarea')?.value,
    rows:[...document.querySelectorAll('.draft')].map(r=>[...r.querySelectorAll<HTMLInputElement>('input,select')].map(e=>({value:e.value,checked:e.checked})))
  })));

  const initial=await snapshot();

  for(const test of extractionCases){
    const started=Date.now();

    try{
      const output=await page.evaluate(async options=>(await (window as any).Capacitor.nativePromise('NativeInference','complete',options)).text as string,{
        id:randomUUID(),
        system:extractionPrompt,
        user:extractionUserMessage(test.raw),
        grammar:extractionOutputGrammar(test.raw),
        maxTokens:extractionMaxTokens
      });

      const rows=parseExtraction(output).transactions;
      const correct=Object.entries(test.expected).every(([key,value])=>key==='count'?rows.length===value:rows.length===1&&rows[0][key as keyof typeof rows[0]]===value);

      report.results.push({
        id:test.id,
        correct,
        count:rows.length,
        evidenceIssues:rows.map(row=>validateEvidence(row,test.raw)),
        elapsedMs:Date.now()-started
      });
    }catch(error){
      report.results.push({
        id:test.id,
        correct:false,
        errorType:error instanceof Error?error.name:'unknown',
        elapsedMs:Date.now()-started
      });
    }

    console.log(report.results.at(-1));
    await writeFile(path,JSON.stringify(report,null,2)+'\n');
  }

  report.previewUnchanged=initial===await snapshot();

  const after=await fingerprint();
  report.changed=sources.filter(p=>before[p]!==after[p]);

  if(!report.previewUnchanged||report.changed.length||modelHash()!==report.modelSha256)
    throw Error('Evaluation state changed');

  report.status='completed';
}catch(error){
  report.status='failed';
  process.exitCode=1;
  console.error(error instanceof Error?error.name:'unknown');
}
finally{
  await browser.close();
  await writeFile(path,JSON.stringify(report,null,2)+'\n');
}
