import { it, expect, vi } from 'vitest';
import { watchNativeActivity, type NativeActivityBridge } from '../../app/native/native-activity';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

it('starts inactive and never overwrites a newer pause event with startup state', async () => {
  let send!: (state: { isActive: boolean }) => void,
    resolve!: (state: { isActive: boolean }) => void;

  const remove = vi.fn(async () => {}),
    receive = vi.fn(),
    failed = vi.fn();

  const bridge: NativeActivityBridge = {
    addListener: async (_, listener) => {
      send = listener;
      return { remove };
    },
    getState: () =>
      new Promise(r => {
        resolve = r;
      }),
  };

  const stop = watchNativeActivity(bridge, receive, failed);
  expect(receive).toHaveBeenLastCalledWith(false);
  await flush();

  send({ isActive: false });
  resolve({ isActive: true });
  await flush();
  expect(receive).toHaveBeenLastCalledWith(false);

  send({ isActive: true });
  expect(receive).toHaveBeenLastCalledWith(true);
  stop();
  send({ isActive: false });
  expect(receive).toHaveBeenLastCalledWith(true);
  expect(remove).toHaveBeenCalledOnce();
  expect(failed).not.toHaveBeenCalled();
});

it('removes late registrations without querying or delivering state after unmount', async () => {
  let resolve!: (handle: { remove: () => Promise<void> }) => void;

  const remove = vi.fn(async () => {}),
    getState = vi.fn(async () => ({ isActive: true })),
    receive = vi.fn();

  const stop = watchNativeActivity(
    {
      addListener: () =>
        new Promise(r => {
          resolve = r;
        }),
      getState,
    },
    receive,
    vi.fn(),
  );

  stop();
  resolve({ remove });
  await flush();
  expect(remove).toHaveBeenCalledOnce();
  expect(getState).not.toHaveBeenCalled();
  expect(receive).toHaveBeenCalledTimes(1);
});

it('keeps reading disabled when the platform state cannot be obtained', async () => {
  const receive = vi.fn(),
    failed = vi.fn();

  const stop = watchNativeActivity(
    {
      addListener: async () => ({ remove: async () => {} }),
      getState: async () => {
        throw new Error('private platform detail');
      },
    },
    receive,
    failed,
  );

  await flush();
  expect(receive).toHaveBeenLastCalledWith(false);
  expect(failed).toHaveBeenCalledWith();
  stop();
});
