import {it,expect} from 'vitest';
import {getLlama} from 'node-llama-cpp';
import {extractionOutputGrammar} from '../../domain/extraction/extraction-output-grammar';
import {grammar,noYearGrammar} from '../../domain/generated/extraction-grammar.json';

it('selects missing-date grammar for short dates and amounts, retaining explicit year formats',()=>{
  for(const raw of ['09/02 7,300원','09/02 2026원','승인 7300원','20260902'])
    expect(extractionOutputGrammar(raw)).toBe(noYearGrammar);

  for(const raw of ['2026-09-02','2026/09/02','2026.09.02','2026년 9월 2일','2026 09 02','2026,09,02'])
    expect(extractionOutputGrammar(raw)).toBe(grammar);
});

it('native token grammar rejects invented date and date evidence, while allowing missing dates',async()=>{
  const llama=await getLlama();

  try{
    const g=await llama.createGrammar({grammar:noYearGrammar}) as unknown as {_testText(text:string):boolean};

    const row={
      issuer:'삼성카드',
      merchant:'식당',
      amount:7300,
      currency:'KRW',
      date:null,
      time:'12:10',
      kind:'purchase',
      installments:1,
      category:'식비',
      evidence:{issuer:'삼성카드',merchant:'식당',amount:'7,300원',date:null,time:'12:10',kind:'승인'}
    };

    expect(g._testText(JSON.stringify({transactions:[row]}))).toBe(true);
    expect(g._testText(JSON.stringify({transactions:[{...row,date:'2026-09-02'}]}))).toBe(false);
    expect(g._testText(JSON.stringify({transactions:[{...row,evidence:{...row.evidence,date:'2026-09-02'}}]}))).toBe(false);
    expect(g._testText('{"transactions":[]}')).toBe(true);
  }finally{
    await llama.dispose();
  }
});
