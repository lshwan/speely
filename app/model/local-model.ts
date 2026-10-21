import { abortScope } from '../abort-scope';
import { cancelCategoryRequests } from './category-client';
import { Capacitor } from '@capacitor/core';
import type { Wllama } from '@wllama/wllama';
import type { DesignCompletion } from '../../domain/design-generation';
import { presentModelError } from '../../domain/model-errors';

let engine: Wllama | null = null;

let running = false;

let modelGeneration = 0;

function checkGeneration(generation: number) {
  if (generation !== modelGeneration) throw new Error('디자인 생성이 취소됐어요.');
}

export async function releaseLocalModels() {
  cancelCategoryRequests();

  modelGeneration++;
  const previous = engine;
  engine = null;

  if (Capacitor.isNativePlatform()) {
    const { releaseNativeModel } = await import('./native-model');
    await releaseNativeModel();
  }

  if (previous) await previous.exit();
}

type LocalModelOptions = { signal?: AbortSignal; onProgress?: (message: string) => void };

async function runExclusively<Result>(
  signal: AbortSignal | undefined,
  task: (generation: number, signal: AbortSignal) => Promise<Result>,
): Promise<Result> {
  signal?.throwIfAborted();
  if (running) throw new Error('다른 디자인을 만들고 있어요. 잠시 후 다시 시도하세요.');
  running = true;

  try {
    return await task(modelGeneration, signal ?? new AbortController().signal);
  } catch (error) {
    throw presentModelError(error);
  } finally {
    running = false;
  }
}

/** Downloads and opens the device model ahead of a design, so its time never counts against the design's budget. */
export async function prepareLocally(options: LocalModelOptions = {}): Promise<void> {
  await runExclusively(options.signal, async (generation, signal) => {
    if (Capacitor.isNativePlatform()) {
      const { prepareNative } = await import('./native-model');
      checkGeneration(generation);
      await prepareNative({ signal, onProgress: options.onProgress });
      return;
    }

    await ensureEngine(generation, options.onProgress);
    checkGeneration(generation);
    signal.throwIfAborted();
  });
}

/** One grammar-constrained completion on this device (WASM in the browser, the native plugin in the apps). Nothing it reads leaves the device. */
export async function completeLocally(
  completion: DesignCompletion,
  options: LocalModelOptions = {},
): Promise<string> {
  return runExclusively(options.signal, async (generation, signal) => {
    if (Capacitor.isNativePlatform()) {
      const { completeNative } = await import('./native-model');
      checkGeneration(generation);
      return completeNative(completion, { signal, onProgress: options.onProgress });
    }

    const activeEngine = await ensureEngine(generation, options.onProgress);
    checkGeneration(generation);
    signal.throwIfAborted();
    return completeInBrowser({
      engine: activeEngine,
      completion,
      generation,
      signal,
      onProgress: options.onProgress,
    });
  });
}

async function completeInBrowser(options: {
  engine: Wllama;
  completion: DesignCompletion;
  generation: number;
  signal: AbortSignal;
  onProgress?: (message: string) => void;
}): Promise<string> {
  const { completion, generation } = options;
  // The completion timeout covers inference only, never the first model download.
  const scope = abortScope([options.signal], completion.timeoutMs);
  let output = '';
  let truncated = false;

  options.onProgress?.('이 기기에서 디자인을 만들고 있어요.');

  try {
    await options.engine.createChatCompletion({
      messages: [
        { role: 'system', content: completion.system },
        { role: 'user', content: completion.user },
      ],
      max_tokens: completion.maxTokens,
      temperature: 0,
      grammar: completion.grammar,
      chat_template_kwargs: { enable_thinking: false },
      abortSignal: scope.signal,
      stream: true,
      onData: chunk => {
        if (generation !== modelGeneration) return;
        output += chunk.choices[0]?.delta.content ?? '';
        if (chunk.choices[0]?.finish_reason === 'length') truncated = true;
      },
    });

    checkGeneration(generation);
    scope.signal.throwIfAborted();
  } finally {
    scope.dispose();
  }

  if (truncated) throw new Error('디자인이 너무 길어요. 요청을 나눠 다시 시도하세요.');
  return output;
}

async function ensureEngine(
  generation: number,
  onProgress?: (message: string) => void,
): Promise<Wllama> {
  checkGeneration(generation);
  if (engine) return engine;

  {
    const { Wllama } = await import('@wllama/wllama');
    checkGeneration(generation);

    onProgress?.('기기용 모델을 준비하고 있어요. 처음에는 파일을 내려받습니다.');
    checkGeneration(generation);

    const absolute = (path: string) => new URL(path, window.location.href).href;
    const next = new Wllama(
      { default: absolute('/wasm/wllama.wasm') },
      { suppressNativeLog: true, allowOffline: true },
    );

    try {
      next.setCompat(null); // Never download an implicit third-party runtime.

      await next.loadModelFromUrl(absolute('/models/extractor.gguf'), {
        n_ctx: 4096,
        n_batch: 128,
        n_ubatch: 128,
        n_gpu_layers: 0,
        n_threads: Math.min(navigator.hardwareConcurrency || 2, 4),
        useCache: true,
        reasoning: false,
        ctx_shift: false,
        progressCallback: ({ loaded, total }) => {
          if (generation === modelGeneration)
            onProgress?.(`기기용 모델 내려받는 중 · ${Math.round((loaded / total) * 100)}%`);
        },
      });

      checkGeneration(generation);
      engine = next;
      return next;
    } catch (error) {
      await next.exit().catch(() => {});
      throw error;
    }
  }
}
