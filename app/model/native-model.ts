import { abortScope } from '../abort-scope';
import { apiSend } from '../api';
import { modelDownloadTicketSchema } from '../../domain/contracts';
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { LlamaContext } from '@cantoo/capacitor-llama';
import type { DesignCompletion } from '../../domain/design-generation';

const files = registerPlugin<{
  status(): Promise<{
    installed: boolean;
    path?: string;
    bytes: number;
    downloading?: boolean;
    downloadedBytes?: number;
  }>;
  install(options: { token: string }): Promise<{ installed: boolean; path: string }>;
}>('NativeModelFiles');

let preparation: Promise<Awaited<ReturnType<typeof files.status>>> | undefined;

async function prepareNativeModel() {
  if (preparation) return preparation;
  const generation = nativeGeneration;

  preparation = (async () => {
    const current = await files.status();
    checkNativeActive(generation);
    if (current.installed) return current;

    const ticket = await apiSend(modelDownloadTicketSchema, '/model-download-ticket', {
      method: 'POST',
    });
    checkNativeActive(generation);

    await files.install({ token: ticket.token });
    checkNativeActive(generation);

    const installed = await files.status();
    checkNativeActive(generation);

    if (!installed.installed)
      throw new Error('기기 모델 준비를 확인하지 못했어요. 다시 시도해 주세요.');
    return installed;
  })();

  try {
    return await preparation;
  } finally {
    preparation = undefined;
  }
}

let context: LlamaContext | undefined;

const androidInference = registerPlugin<{
  complete(options: {
    id: string;
    system: string;
    user: string;
    grammar: string;
    maxTokens: number;
  }): Promise<{ text: string }>;
  cancel(options: { id: string }): Promise<void>;
}>('NativeInference');

const androidRequests = new Set<string>();

let nativeGeneration = 0;

function checkNativeActive(generation: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (generation !== nativeGeneration) throw new Error('디자인 생성이 취소됐어요.');
}

let iosRunning = false;

export async function releaseNativeModel() {
  nativeGeneration++;
  const previous = context;
  context = undefined;

  await Promise.all(
    [...androidRequests]
      .map(id => androidInference.cancel({ id }))
      .concat(previous ? [previous.release()] : []),
  );
}

export const designProgress = '이 기기에서 디자인을 만들고 있어요.';

const noThinking = (user: string) => user + '\n/no_think';

async function installedModelMessage() {
  const installed = await files.status();
  return {
    installed,
    message: installed.installed ? '기기용 모델을 여는 중…' : '기기용 모델 639MB를 내려받는 중…',
  };
}

async function ensureAndroidModel(
  generation: number,
  options: { signal: AbortSignal; onProgress?: (message: string) => void },
) {
  const { installed, message } = await installedModelMessage();
  checkNativeActive(generation, options.signal);
  options.onProgress?.(message);
  checkNativeActive(generation, options.signal);

  if (!installed.installed) await prepareNativeModel();
  checkNativeActive(generation, options.signal);
}

async function completeOnAndroid(
  completion: DesignCompletion,
  options: { signal: AbortSignal; onProgress?: (message: string) => void },
): Promise<string> {
  const { signal } = options;
  const id = crypto.randomUUID(),
    generation = nativeGeneration;

  androidRequests.add(id);
  const cancel = () => {
    void androidInference.cancel({ id }).catch(() => {});
  };

  try {
    await ensureAndroidModel(generation, options);

    // The completion timeout covers inference only, never the first model download.
    const scope = abortScope([signal], completion.timeoutMs);
    scope.signal.addEventListener('abort', cancel, { once: true });

    try {
      options.onProgress?.(designProgress);
      checkNativeActive(generation, scope.signal);
      const result = await androidInference
        .complete({
          id,
          system: completion.system,
          user: noThinking(completion.user),
          grammar: completion.grammar,
          maxTokens: completion.maxTokens,
        })
        .catch((error: unknown) => {
          // A cancelled request rejects with the plugin's message; report why it was cancelled instead.
          checkNativeActive(generation, scope.signal);
          throw error;
        });

      checkNativeActive(generation, scope.signal);
      return result.text;
    } finally {
      scope.signal.removeEventListener('abort', cancel);
      scope.dispose();
    }
  } finally {
    androidRequests.delete(id);
  }
}

async function openIosContext(
  generation: number,
  options: { signal: AbortSignal; onProgress?: (message: string) => void },
): Promise<LlamaContext> {
  if (context) return context;

  const { installed, message } = await installedModelMessage();
  checkNativeActive(generation, options.signal);
  options.onProgress?.(message);
  checkNativeActive(generation, options.signal);

  const path = installed.installed ? installed.path : (await prepareNativeModel()).path;
  checkNativeActive(generation, options.signal);
  if (!path) throw new Error('기기 모델 준비를 확인하지 못했어요. 다시 시도해 주세요.');

  const { LlamaContext } = await import('@cantoo/capacitor-llama');
  checkNativeActive(generation, options.signal);

  const created = await LlamaContext.from({
    model: path,
    n_ctx: 4096,
    n_batch: 128,
    n_threads: 4,
    n_gpu_layers: 0,
  });

  // A context created after logout must never become the next user's cached model.
  try {
    checkNativeActive(generation, options.signal);
  } catch (error) {
    await created.release();
    throw error;
  }

  context = created;
  return created;
}

async function completeOnIos(
  completion: DesignCompletion,
  options: { signal: AbortSignal; onProgress?: (message: string) => void },
): Promise<string> {
  if (iosRunning) throw new Error('다른 디자인을 만들고 있어요. 잠시 후 다시 시도하세요.');
  iosRunning = true;
  const generation = nativeGeneration;

  try {
    const activeContext = await openIosContext(generation, options);
    const cancel = () => {
      void activeContext.stopCompletion().catch(() => {});
    };
    const scope = abortScope([options.signal], completion.timeoutMs);
    scope.signal.addEventListener('abort', cancel, { once: true });

    try {
      options.onProgress?.(designProgress);
      checkNativeActive(generation, scope.signal);

      const result = await activeContext.completion({
        messages: [
          { role: 'system', content: completion.system },
          { role: 'user', content: noThinking(completion.user) },
        ],
        grammar: completion.grammar,
        n_predict: completion.maxTokens,
        temperature: 0,
      });

      checkNativeActive(generation, scope.signal);
      return result.text;
    } finally {
      scope.signal.removeEventListener('abort', cancel);
      scope.dispose();
    }
  } finally {
    iosRunning = false;
  }
}

/** Aborting the caller's signal stops native generation; the completion's timeout starts once the model is ready. */
export async function completeNative(
  completion: DesignCompletion,
  options: { signal: AbortSignal; onProgress?: (message: string) => void },
): Promise<string> {
  options.signal.throwIfAborted();
  return Capacitor.getPlatform() === 'android'
    ? completeOnAndroid(completion, options)
    : completeOnIos(completion, options);
}

/** Downloads or opens the device model ahead of a design, so its time never counts against the design's budget. */
export async function prepareNative(options: {
  signal: AbortSignal;
  onProgress?: (message: string) => void;
}): Promise<void> {
  options.signal.throwIfAborted();
  const generation = nativeGeneration;

  if (Capacitor.getPlatform() === 'android') {
    await ensureAndroidModel(generation, options);
    return;
  }

  await openIosContext(generation, options);
}
