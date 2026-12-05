import { it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  install: vi.fn(),
  complete: vi.fn(),
  cancel: vi.fn(),
  api: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android' },
  registerPlugin: (name: string) =>
    name === 'NativeModelFiles'
      ? { status: mocks.status, install: mocks.install }
      : { complete: mocks.complete, cancel: mocks.cancel },
}));

vi.mock('../../app/api', async () =>
  (await import('./stubbed-api')).stubbedApi((...request) => mocks.api(...request)),
);

const completion = {
  system: 'prompt',
  user: 'raw',
  grammar: 'grammar',
  maxTokens: 40,
  timeoutMs: 1000,
};

const options = () => ({ signal: new AbortController().signal });

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  mocks.status.mockResolvedValue({ installed: true, path: 'unused' });
  mocks.complete.mockResolvedValue({ text: 'result' });
  mocks.cancel.mockResolvedValue(undefined);
});

it('logout during model preparation prevents a later native inference', async () => {
  let finish!: (value: unknown) => void;
  mocks.status.mockReturnValue(
    new Promise(r => {
      finish = r;
    }),
  );

  const model = await import('../../app/model/native-model');
  const operation = model.completeNative(completion, options());
  const rejected = expect(operation).rejects.toThrow('취소');

  await model.releaseNativeModel();
  finish({ installed: true });
  await rejected;
  expect(mocks.complete).not.toHaveBeenCalled();
});

it('release during native inference cancels only its request and discards its late result', async () => {
  let finish!: (value: unknown) => void;
  mocks.complete.mockReturnValue(
    new Promise(r => {
      finish = r;
    }),
  );

  const model = await import('../../app/model/native-model');
  const operation = model.completeNative(completion, options());
  const rejected = expect(operation).rejects.toThrow('취소');

  await vi.waitFor(() => expect(mocks.complete).toHaveBeenCalledOnce());
  const id = mocks.complete.mock.calls[0][0].id;

  await model.releaseNativeModel();
  expect(mocks.cancel).toHaveBeenCalledWith({ id });
  finish({ text: 'stale' });
  await rejected;
});

it('completed requests are removed before later release', async () => {
  const model = await import('../../app/model/native-model');
  await expect(model.completeNative(completion, options())).resolves.toBe('result');
  await model.releaseNativeModel();
  expect(mocks.cancel).not.toHaveBeenCalled();
});

it('passes a cancellation through to its exact native request', async () => {
  let finish!: (value: unknown) => void;
  mocks.complete.mockReturnValue(
    new Promise(r => {
      finish = r;
    }),
  );

  const model = await import('../../app/model/native-model'),
    controller = new AbortController();

  const operation = model.completeNative(completion, { signal: controller.signal });
  const rejected = expect(operation).rejects.toMatchObject({ name: 'AbortError' });

  await vi.waitFor(() => expect(mocks.complete).toHaveBeenCalledOnce());
  const id = mocks.complete.mock.calls[0][0].id;

  controller.abort();
  expect(mocks.cancel).toHaveBeenCalledWith({ id });
  finish({ text: 'late output' });
  await rejected;
});

it('downloads a missing model through a ticket before the first completion', async () => {
  mocks.status
    .mockResolvedValueOnce({ installed: false, bytes: 639446688 })
    .mockResolvedValueOnce({ installed: false, bytes: 639446688 })
    .mockResolvedValue({ installed: true, bytes: 639446688 });
  mocks.api.mockResolvedValue({ token: 'synthetic-ticket' });
  mocks.install.mockResolvedValue({ installed: true });

  const model = await import('../../app/model/native-model');
  await expect(model.completeNative(completion, options())).resolves.toBe('result');

  expect(mocks.api.mock.calls[0].slice(0, 2)).toEqual(['/model-download-ticket', 'POST']);
  expect(mocks.install).toHaveBeenCalledWith({ token: 'synthetic-ticket' });
  expect(mocks.complete).toHaveBeenCalledOnce();
  expect(mocks.complete.mock.calls[0][0]).toMatchObject({
    system: 'prompt',
    user: 'raw\n/no_think',
    grammar: 'grammar',
    maxTokens: 40,
  });
});

it('does not download an installed model or run on an unconfirmed installation', async () => {
  const model = await import('../../app/model/native-model');
  await model.completeNative(completion, options());
  expect(mocks.api).not.toHaveBeenCalled();
  expect(mocks.install).not.toHaveBeenCalled();

  mocks.complete.mockClear();
  mocks.status.mockResolvedValue({ installed: false });
  mocks.api.mockResolvedValue({ token: 'synthetic-ticket' });
  mocks.install.mockResolvedValue({ installed: true });

  await expect(model.completeNative(completion, options())).rejects.toThrow('확인하지 못했어요');
  expect(mocks.complete).not.toHaveBeenCalled();
});

it('shares an in-flight setup download between simultaneous completions', async () => {
  let finish!: (value: unknown) => void;
  mocks.status
    .mockResolvedValueOnce({ installed: false })
    .mockResolvedValueOnce({ installed: false })
    .mockResolvedValueOnce({ installed: false })
    .mockResolvedValue({ installed: true });
  mocks.api.mockResolvedValue({ token: 'synthetic-ticket' });
  mocks.install.mockReturnValue(
    new Promise(r => {
      finish = r;
    }),
  );

  const model = await import('../../app/model/native-model'),
    first = model.completeNative(completion, options()),
    second = model.completeNative(completion, options());

  await vi.waitFor(() => expect(mocks.install).toHaveBeenCalledOnce());
  finish({ installed: true });
  await Promise.all([first, second]);
  expect(mocks.api).toHaveBeenCalledOnce();
  expect(mocks.complete).toHaveBeenCalledTimes(2);
});

it('starts the completion timeout only after a first download that outlasts it', async () => {
  mocks.status
    .mockResolvedValueOnce({ installed: false })
    .mockResolvedValueOnce({ installed: false })
    .mockResolvedValue({ installed: true });
  mocks.api.mockResolvedValue({ token: 'synthetic-ticket' });
  mocks.install.mockImplementation(
    () => new Promise(resolve => setTimeout(() => resolve({ installed: true }), 60)),
  );

  const model = await import('../../app/model/native-model');
  await expect(model.completeNative({ ...completion, timeoutMs: 20 }, options())).resolves.toBe(
    'result',
  );
});

it('cancels a native inference that outlasts its completion timeout', async () => {
  // Like the plugin, a cancelled request rejects its pending completion.
  mocks.complete.mockReturnValue(
    new Promise((_resolve, reject) => {
      mocks.cancel.mockImplementation(async () => reject(new Error('cancelled')));
    }),
  );

  const model = await import('../../app/model/native-model');
  await expect(
    model.completeNative({ ...completion, timeoutMs: 20 }, options()),
  ).rejects.toMatchObject({ name: 'TimeoutError' });
  expect(mocks.cancel).toHaveBeenCalledWith({ id: mocks.complete.mock.calls[0][0].id });
});
