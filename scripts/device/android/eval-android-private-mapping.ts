// Read-only native-model evaluation. No imports are saved and no UI is edited.
import {chromium} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {tableMappingPrompt,tableMappingGrammar,tableMappingSchema,validateTableMapping} from '../../../domain/extraction/table-mapping';
import {extractionUserMessage} from '../../../domain/extraction/extraction';

const format=process.env.SPEELY_ANDROID_MAPPING_FORMAT??'production';

if(!['production','plain','empty-think'].includes(format))throw Error('Unknown native mapping format');

const serial=process.env.SPEELY_ANDROID_SERIAL;

if(!serial)throw Error('SPEELY_ANDROID_SERIAL is required');

const adb=(...args:string[])=>execFileSync('adb',['-s',serial,...args],{encoding:'utf8'}).trim();

const modelHash=()=>adb('shell','run-as','app.speely.diary','sha256sum','files/speely-models/extractor-v1.gguf').split(/\s/)[0];

const sha=(text:string)=>createHash('sha256').update(text).digest('hex');

const definitions=[
  {id:'sample-a',header:2,expected:{merchantColumn:9,amountColumn:11,dateColumn:1}},
  {id:'sample-b',header:28,expected:{merchantColumn:2,amountColumn:3,dateColumn:1}}
];

const cases=await Promise.all(definitions.map(async definition=>({
  ...definition,
  headers:JSON.parse(await readFile(`.cache/private-card-samples/${definition.id}-cells.json`,'utf8'))[definition.header] as string[],
})));

cases.push({
  id:'billing-only',
  header:0,
  headers:['청구금액','납부일','계좌번호'],
  expected:{merchantColumn:0,amountColumn:0,dateColumn:0}
},{
  id:'duplicate-amount',
  header:0,
  headers:['가맹점명','이용금액','이용금액','거래일자'],
  expected:{merchantColumn:1,amountColumn:0,dateColumn:4}
});

const sources=['scripts/device/android/eval-android-private-mapping.ts','domain/extraction/table-mapping.ts','domain/extraction/extraction.ts',...definitions.map(d=>`.cache/private-card-samples/${d.id}-cells.json`)];

const fingerprint=async()=>Object.fromEntries(await Promise.all(sources.map(async p=>[p,sha(await readFile(p,'utf8'))])));

const before=await fingerprint();

const report={
  status:'running',
  format,
  startedAt:new Date().toISOString(),
  device:adb('shell','getprop','ro.product.model'),
  modelSha256:modelHash(),
  sourceSha256:before,
  results:[] as Record<string,unknown>[],
  previewUnchanged:false,
  changed:[] as string[],
  scope:'Physical Android native model with production prompt/grammar and private header labels only. format=production uses NativeInference; plain/empty-think use the evaluation-only CapacitorLlama interface with fresh contexts. No UI button flow, whole-file import, account writes or external model API.'
};

const path=process.env.SPEELY_ANDROID_MAPPING_REPORT??`reports/android-private-mapping-${Date.now()}.json`;

await writeFile(path,JSON.stringify(report,null,2)+'\n',{flag:'wx'});

const browser=await chromium.connectOverCDP(process.env.SPEELY_ANDROID_CDP??'http://127.0.0.1:9227');

try{
  const page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://localhost'));
  if(!page)throw Error('Native app is not open');

  const snapshot=async()=>sha(await page.evaluate(()=>JSON.stringify({
    raw:document.querySelector('textarea')?.value,
    rows:[...document.querySelectorAll('.draft')].map(r=>[...r.querySelectorAll<HTMLInputElement>('input,select')].map(e=>({value:e.value,checked:e.checked})))
  })));

  const initial=await snapshot();

  for(const test of cases){
    const raw=test.headers.map((label,index)=>label?`${index+1}: ${String(label).replace(/\s+/g,' ')}`:'').filter(Boolean).join('\n');
    const started=Date.now();

    const output=await page.evaluate(async ({format,options})=>{
      const capacitor=(window as unknown as {Capacitor:{nativePromise:(plugin:string,method:string,options:unknown)=>Promise<any>}}).Capacitor;
      const call=capacitor.nativePromise.bind(capacitor,'CapacitorLlama');
      if(format==='production')return (await capacitor.nativePromise('NativeInference','complete',options)).text as string;
      const installed=await capacitor.nativePromise('NativeModelFiles','status',{});
      if(!installed.installed||!installed.path)throw Error('Installed model required');
      const id=Math.floor(Math.random()*100000000)+100000;
      await call('initContext',{id,model:installed.path,n_ctx:4096,n_batch:128,n_threads:4,n_gpu_layers:0});
      let expired=false;

      const timer=setTimeout(()=>{
        expired=true;
        void call('stopCompletion',{id});
      },120000);

      try{
        const formatted=await call('getFormattedChat',{
          id,
          messages:JSON.stringify([{role:'system',content:options.system},{role:'user',content:options.user}]),
          chatTemplate:''
        });

        if(typeof formatted?.prompt!=='string'||!formatted.prompt.endsWith('<|im_start|>assistant\n'))
          throw Error('Unexpected native prompt suffix');

        const prompt=formatted.prompt+(format==='empty-think'?'<think>\n\n</think>\n\n':'');

        const result=await call('completion',{
          id,
          params:{
            prompt,
            grammar:options.grammar,
            n_predict:options.maxTokens,
            temperature:0,
            emit_partial_completion:false
          }
        });

        if(expired)throw Error('Native comparison timed out');
        return result.text as string;
      }finally{
        clearTimeout(timer);
        await call('releaseContext',{id});
      }
    },{
      format,
      options:{
        id:randomUUID(),
        system:tableMappingPrompt,
        user:extractionUserMessage(raw),
        grammar:tableMappingGrammar,
        maxTokens:150
      }
    });

    const mapping=tableMappingSchema.parse(JSON.parse(output));

    let validation='accepted';

    try{
      if(!validateTableMapping(mapping,test.headers))validation='not-importable';
    }catch{
      validation='rejected';
    }

    const result={
      sample:test.id,
      mapping,
      correct:Object.entries(test.expected).every(([k,v])=>mapping[k as keyof typeof mapping]===v),
      validation,
      elapsedMs:Date.now()-started
    };

    report.results.push(result);
    console.log(result);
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
  console.error(error instanceof Error?(['Unexpected native prompt suffix','Installed model required','Native comparison timed out'].find(code=>error.message.includes(code))??error.name):'unknown');
}
finally{
  await browser.close();
  await writeFile(path,JSON.stringify(report,null,2)+'\n');
}
