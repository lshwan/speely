import { it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  from: vi.fn(),
  completion: vi.fn(),
  release: vi.fn(),
  stop: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'ios' },
  registerPlugin: () => ({ status: mocks.status }),
}));

vi.mock('@cantoo/capacitor-llama', () => ({ LlamaContext: { from: mocks.from } }));

vi.mock('../../app/api', () => ({ apiSend: vi.fn() }));

const instance = () => ({
  completion: mocks.completion,
  release: mocks.release,
  stopCompletion: mocks.stop,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  mocks.status.mockResolvedValue({ installed: true, path: 'synthetic-model' });
  mocks.from.mockImplementation(async () => instance());
  mocks.completion.mockResolvedValue({ text: 'result' });
  mocks.release.mockResolvedValue(undefined);
  mocks.stop.mockResolvedValue(undefined);
});

afterEach(() => vi.useRealTimers());

const completion = (user: string) => ({
  system: 'prompt',
  user,
  grammar: 'grammar',
  maxTokens: 40,
  timeoutMs: 1000,
});

const options = () => ({ signal: new AbortController().signal });

it('logout during status lookup prevents context creation', async () => {
  const pending = deferred<unknown>();
  mocks.status.mockReturnValue(pending.promise);

  const model = await import('../../app/model/native-model');
  const operation = model.completeNative(completion('raw'), options());
  const rejected = expect(operation).rejects.toThrow('취소');

  await model.releaseNativeModel();
  pending.resolve({ installed: true, path: 'synthetic-model' });
  await rejected;
  expect(mocks.from).not.toHaveBeenCalled();
});

it.each(['logout', 'abort'])(
  '%s during context creation releases it and never reuses it',
  async reason => {
    const pending = deferred<unknown>();
    mocks.from.mockReturnValueOnce(pending.promise);

    const model = await import('../../app/model/native-model'),
      controller = new AbortController();

    const operation = model.completeNative(completion('raw'), { signal: controller.signal });
    const rejected = expect(operation).rejects.toThrow();

    await vi.waitFor(() => expect(mocks.from).toHaveBeenCalledOnce());

    if (reason === 'logout') await model.releaseNativeModel();
    else controller.abort();

    pending.resolve(instance());
    await rejected;
    expect(mocks.release).toHaveBeenCalledOnce();
    expect(mocks.completion).not.toHaveBeenCalled();

    await expect(model.completeNative(completion('new'), options())).resolves.toBe('result');
    expect(mocks.from).toHaveBeenCalledTimes(2);
  },
);

it('logout discards a late completion and allows a fresh context afterwards', async () => {
  const pending = deferred<unknown>();
  mocks.completion.mockReturnValueOnce(pending.promise);

  const model = await import('../../app/model/native-model');
  const operation = model.completeNative(completion('raw'), options());
  const rejected = expect(operation).rejects.toThrow('취소');

  await vi.waitFor(() => expect(mocks.completion).toHaveBeenCalledOnce());
  await model.releaseNativeModel();
  expect(mocks.release).toHaveBeenCalledOnce();

  pending.resolve({ text: 'stale' });
  await rejected;

  await expect(model.completeNative(completion('new'), options())).resolves.toBe('result');
  expect(mocks.from).toHaveBeenCalledTimes(2);
});

it('rejects overlapping context creation but reuses the context for sequential jobs', async () => {
  const pending = deferred<unknown>();
  mocks.from.mockReturnValueOnce(pending.promise);

  const model = await import('../../app/model/native-model');
  const first = model.completeNative(completion('raw'), options());

  await expect(model.completeNative(completion('other'), options())).rejects.toThrow('다른 디자인');

  await vi.waitFor(() => expect(mocks.from).toHaveBeenCalledOnce());
  pending.resolve(instance());
  await first;

  await expect(model.completeNative(completion('next'), options())).resolves.toBe('result');
  expect(mocks.from).toHaveBeenCalledOnce();
});

it('aborting completion stops its context and discards its late output', async () => {
  const pending = deferred<unknown>();
  mocks.completion.mockReturnValueOnce(pending.promise);

  const model = await import('../../app/model/native-model'),
    controller = new AbortController();

  const operation = model.completeNative(completion('raw'), { signal: controller.signal });
  const rejected = expect(operation).rejects.toMatchObject({ name: 'AbortError' });

  await vi.waitFor(() => expect(mocks.completion).toHaveBeenCalledOnce());
  controller.abort();
  expect(mocks.stop).toHaveBeenCalledOnce();
  pending.resolve({ text: 'stale' });
  await rejected;
});

it('a timeout from the caller stops the original context and refuses the late result', async () => {
  const pending = deferred<unknown>();
  mocks.completion.mockReturnValueOnce(pending.promise);

  const model = await import('../../app/model/native-model'),
    controller = new AbortController();

  const operation = model.completeNative(completion('raw'), { signal: controller.signal });
  const rejected = expect(operation).rejects.toMatchObject({ name: 'TimeoutError' });

  await vi.waitFor(() => expect(mocks.completion).toHaveBeenCalledOnce());
  controller.abort(new DOMException('Operation timed out', 'TimeoutError'));
  expect(mocks.stop).toHaveBeenCalledOnce();
  pending.resolve({ text: 'late' });
  await rejected;
});
