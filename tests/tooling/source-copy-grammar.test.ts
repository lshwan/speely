import {it,expect} from 'vitest';
import {getLlama} from 'node-llama-cpp';
import {sourceCopyMerchantGrammar} from '../../experiments/extraction/source-copy-grammar';
import {noYearGrammar} from '../../domain/generated/extraction-grammar.json';

it('limits merchant and its evidence to contiguous source spans without interpreting their meaning',async()=>{
  const raw='승인 CAFE 온도 / "오늘"\n달빛🌙 9,600원';

  const llama=await getLlama();

  try{
    const g=await llama.createGrammar({grammar:sourceCopyMerchantGrammar(noYearGrammar,raw)}) as unknown as {_testText(text:string):boolean};

    const row={
      issuer:null,
      merchant:null as string|null,
      amount:9600,
      currency:'KRW',
      date:null,
      time:null,
      kind:'purchase',
      installments:1,
      category:'기타',
      evidence:{issuer:null,merchant:null as string|null,amount:'9,600원',date:null,time:null,kind:'승인'}
    };

    const accepts=(merchant:string|null,evidence=merchant)=>g._testText(JSON.stringify({transactions:[{...row,merchant,evidence:{...row.evidence,merchant:evidence}}]}));

    for(const span of ['CAFE 온도','온도','"오늘"','달빛🌙','오늘"\n달빛',raw,null])
      expect(accepts(span),String(span)).toBe(true);

    for(const invented of ['small restaurant','CAFE온도','달빛☀','온도 CAFE','지десь'])
      expect(accepts(invented),invented).toBe(false);

    expect(accepts('CAFE 온도','small restaurant')).toBe(false);
    expect(g._testText('{"transactions":[]}')).toBe(true);
  }finally{
    await llama.dispose();
  }
});

it('fails explicitly outside bounded evaluation inputs or if adapter rule names change',()=>{
  for(const raw of ['', 'a'.repeat(121)])
    expect(()=>sourceCopyMerchantGrammar(noYearGrammar,raw)).toThrow();

  expect(()=>sourceCopyMerchantGrammar('root ::= "x"','abc')).toThrow();
});
