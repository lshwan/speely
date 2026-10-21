import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ load: vi.fn(), complete: vi.fn() }));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

vi.mock('../../app/model/category-client', () => ({ cancelCategoryRequests: vi.fn() }));

vi.mock('@wllama/wllama', () => ({
  Wllama: class {
    setCompat(): void {}
    loadModelFromUrl = mocks.load;
    createChatCompletion = mocks.complete;
    async exit(): Promise<void> {}
  },
}));

const completion = {
  system: 'prompt',
  user: 'synthetic request',
  grammar: 'root ::= "{}"',
  maxTokens: 40,
  timeoutMs: 20,
};

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal('window', { location: { href: 'http://localhost/' } });
  vi.stubGlobal('navigator', { hardwareConcurrency: 2 });
});

it('does not count the first model download against the completion timeout', async () => {
  mocks.load.mockImplementation(() => new Promise(resolve => setTimeout(resolve, 60)));
  mocks.complete.mockImplementation(async (options: { onData: (chunk: unknown) => void }) => {
    options.onData({ choices: [{ delta: { content: '{}' }, finish_reason: 'stop' }] });
  });

  const model = await import('../../app/model/local-model');
  await expect(model.completeLocally(completion)).resolves.toBe('{}');
});

it('aborts a browser completion that outlasts its timeout with the design timeout message', async () => {
  mocks.load.mockResolvedValue(undefined);
  mocks.complete.mockImplementation(
    (options: { abortSignal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        options.abortSignal.addEventListener('abort', () => reject(options.abortSignal.reason), {
          once: true,
        });
      }),
  );

  const model = await import('../../app/model/local-model');
  await expect(model.completeLocally(completion)).rejects.toThrow('시간이 오래 걸려요');
});

it('prepares the engine once so the following completions skip the download', async () => {
  mocks.load.mockImplementation(() => new Promise(resolve => setTimeout(resolve, 60)));
  mocks.complete.mockImplementation(async (options: { onData: (chunk: unknown) => void }) => {
    options.onData({ choices: [{ delta: { content: '{}' }, finish_reason: 'stop' }] });
  });

  const model = await import('../../app/model/local-model');
  await model.prepareLocally();
  await expect(model.completeLocally(completion)).resolves.toBe('{}');
  expect(mocks.load).toHaveBeenCalledOnce();
});
