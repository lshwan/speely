import { getLlama, LlamaChatSession, ChatMLChatWrapper, type Llama, type LlamaModel } from 'node-llama-cpp';
import type { GbnfJsonSchema } from 'node-llama-cpp';
import { adaptNullableSchema,compactGbnf } from '../../domain/extraction/extraction-grammar';
import {ApiError} from '../api-errors';

export type GenerationOptions={grammarMode?:'compact'|'standard';timeoutMs?:number};

export interface ServerModel {
  generate(schema: object, system: string, input: string, options?:GenerationOptions): Promise<unknown>;
  close?(): Promise<void>;
}

// Runs on the API host. This is separate from the device-side transaction model.
// No external provider, API key, or transaction export is implicit.
export class LocalServerModel implements ServerModel {
  private llama?: Llama;
  private model?: LlamaModel;
  private busy = false;
  constructor(private readonly modelPath: string, private readonly diagnosticChunk?: (chunk:string)=>void, private readonly grammarMode:'compact'|'standard'='compact') {}

  get runtimeInfo(){
    return {gpu:this.llama?.gpu,gpuLayers:this.model?.gpuLayers};
  }

  async generate(schema: object, system: string, input: string, options?:GenerationOptions) {
    if (this.busy) throw new ApiError(429, '다른 요청을 처리하고 있어요. 잠시 후 다시 시도하세요.');
    if (input.length > 16000) throw new ApiError(400, '요청이 너무 길어요. 요소를 줄여서 다시 시도하세요.');
    this.busy = true;

    try {
      this.llama ??= await getLlama();
      this.model ??= await this.llama.loadModel({ modelPath: this.modelPath });
      const schemaGrammar = await this.llama.createGrammarForJsonSchema(adaptNullableSchema(schema) as Extract<GbnfJsonSchema, {type:'object'}>);
      // Permit normal JSON spacing for literal text copying; the default planner remains compact.
      const grammar = (options?.grammarMode??this.grammarMode)==='standard'?schemaGrammar:await this.llama.createGrammar({grammar:compactGbnf(schemaGrammar.grammar)});
      const context = await this.model.createContext({ contextSize: 4096, sequences: 1 });

      try {
        const session = new LlamaChatSession({ contextSequence: context.getSequence(), systemPrompt: system,chatWrapper:new ChatMLChatWrapper() });

        try {
          const output = await session.prompt(input + '\n/no_think', {
            grammar,
            temperature: 0,
            maxTokens: 3000,
            onTextChunk:this.diagnosticChunk,
            signal: AbortSignal.timeout(Math.min(90000,Math.max(1,options?.timeoutMs??90000))),
          });

          return JSON.parse(output);
        } finally {
          session.dispose({disposeSequence:true});
        }
      } finally {
        await context.dispose();
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(503, 'AI 응답을 완료하지 못했어요. 잠시 후 다시 시도하세요.',{cause:error});
    } finally {
      this.busy = false;
    }
  }

  async close() {
    await this.model?.dispose();
    await this.llama?.dispose();
  }
}
