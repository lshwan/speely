import { z } from 'zod';
import type { GbnfJsonSchema } from 'node-llama-cpp';
import { extractionSchema } from '../shared/contracts';

// llama.cpp's schema adapter supports oneOf, but silently treats anyOf as null.
// Zod emits anyOf for nullable values. Only convert disjoint nullable unions;
// other unions need an explicit adapter rather than silently losing constraints.
export function adaptNullableSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(adaptNullableSchema);
  if (!value || typeof value !== 'object') return value;
  const node = value as Record<string, unknown>;
  if ('anyOf' in node) {
    const alternatives = node.anyOf;
    if (!Array.isArray(alternatives) || alternatives.length !== 2 ||
      alternatives.filter(x => x?.type === 'null').length !== 1 ||
      !alternatives.some(x => typeof x?.type === 'string' && x.type !== 'null')) {
      throw new Error('Unsupported non-nullable anyOf in extraction grammar');
    }
    return Object.fromEntries(Object.entries(node).map(([key, val]) =>
      [key === 'anyOf' ? 'oneOf' : key, adaptNullableSchema(val)]));
  }
  return Object.fromEntries(Object.entries(node).map(([key, val]) => [key, adaptNullableSchema(val)]));
}

export const extractionGrammarSchema = adaptNullableSchema(z.toJSONSchema(extractionSchema)) as
  Extract<GbnfJsonSchema, { type: 'object' }>;

// Structural whitespace adds many generated tokens on small devices. Keep the
// string terminals unchanged so spaces inside merchant names remain intact.
export function compactGbnf(grammar:string):string{
  return grammar.split('\n').map(line=>{
    if(line.startsWith('root ::= ')){
      // The node adapter normally stops on four newlines using a separate
      // callback. Portable WASM/native samplers need a finite root instead.
      const suffix=' "\\n\\n\\n\\n" [\\n]*';
      if(!line.endsWith(suffix))throw new Error('Unexpected JSON grammar terminator; review the runtime adapter');
      line=line.slice(0,-suffix.length);
    }
    if(/^whitespace-[\w-]+ ::= /.test(line))return line.split(' ::= ')[0]+' ::= ""';
    if(/^comma-whitespace-[\w-]+ ::= /.test(line))return line.split(' ::= ')[0]+' ::= ","';
    return line.replaceAll('[ ]?','');
  }).join('\n');
}

export function withoutDateSchema(input=extractionGrammarSchema){
  const schema=structuredClone(input);
  const transaction=schema.properties!.transactions as unknown as {items:{properties:Record<string,unknown>}};
  transaction.items.properties.date={type:'null'};
  (transaction.items.properties.evidence as {properties:Record<string,unknown>}).properties.date={type:'null'};
  return schema;
}
