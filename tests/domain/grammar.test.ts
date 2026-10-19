import { describe, it, expect } from 'vitest';
import { adaptNullableSchema, extractionGrammarSchema,compactGbnf } from '../../domain/extraction/extraction-grammar';
import { getLlama } from 'node-llama-cpp';

describe('extraction grammar regression', () => {
  it('allows populated transaction fields as well as missing values', async () => {
    const llama = await getLlama();

    try {
      const grammar = await llama.createGrammarForJsonSchema(extractionGrammarSchema);

      const populated = {
        issuer: '삼성카드',
        merchant: '테스트식당',
        amount: 9000,
        currency: 'KRW',
        date: '2026-09-08',
        time: '12:30',
        kind: 'purchase',
        installments: 1,
        category: '식비',
        evidence: {
          issuer: '삼성카드',
          merchant: '테스트식당',
          amount: '9,000원',
          date: '2026-09-08',
          time: '12:30',
          kind: '승인'
        }
      };

      expect(grammar.parse(JSON.stringify({ transactions: [populated] }))).toEqual({ transactions: [populated] });
      expect(() => grammar.parse(JSON.stringify({ transactions: [{ ...populated, date: null }] }))).not.toThrow();
      // Exercise native token grammar, not just JSON-schema post-validation.
      const native = grammar as unknown as { _testText(text: string): boolean };
      expect(native._testText(JSON.stringify({ transactions: [populated] }) + '\n\n\n\n')).toBe(true);
      expect(native._testText(JSON.stringify({ transactions: [{...populated, date:null}] }) + '\n\n\n\n')).toBe(true);
      expect(native._testText(JSON.stringify({ transactions: [{...populated, kind:'arbitrary'}] }) + '\n\n\n\n')).toBe(false);
      const compact=await llama.createGrammar({grammar:compactGbnf(grammar.grammar)});
      const compactNative=compact as unknown as {_testText(text:string):boolean};
      expect(compactNative._testText(JSON.stringify({transactions:[{...populated,merchant:'카페 이름'}]}))).toBe(true);
      expect(compactNative._testText(JSON.stringify({transactions:[populated]})+'\n')).toBe(false);
    } finally {
      await llama.dispose();
    }
  }, 30000);

  it('refuses unsupported unions rather than emitting a null-only grammar', () => {
    expect(() => adaptNullableSchema({ anyOf: [{type:'string'},{type:'number'}] })).toThrow();
  });
});
