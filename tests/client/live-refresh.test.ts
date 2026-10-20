import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  liveRefreshIntervalMs,
  startLiveRefresh,
  visibleAgainQuietMs,
} from '../../app/ledger/live-refresh';

type VisibilityDriver = { set: (visible: boolean) => void; stopped: () => boolean };

function visibilityDriver(
  initial: boolean,
): VisibilityDriver & { watch: (receive: (visible: boolean) => void) => () => void } {
  let receiver: ((visible: boolean) => void) | undefined,
    stopped = false;

  return {
    watch: receive => {
      receiver = receive;
      receive(initial);
      return () => {
        stopped = true;
      };
    },
    set: visible => receiver?.(visible),
    stopped: () => stopped,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it('polls every 30 seconds while visible, not again at start-up, and refreshes when visible again', async () => {
  const refresh = vi.fn(async (_signal: AbortSignal) => {});
  const visibility = visibilityDriver(true);
  const stop = startLiveRefresh({ refresh, watchVisibility: visibility.watch });

  expect(refresh).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(liveRefreshIntervalMs);
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(liveRefreshIntervalMs);
  expect(refresh).toHaveBeenCalledTimes(2);

  visibility.set(false);
  await vi.advanceTimersByTimeAsync(liveRefreshIntervalMs * 4);
  expect(refresh).toHaveBeenCalledTimes(2);

  visibility.set(true);
  expect(refresh).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(liveRefreshIntervalMs);
  expect(refresh).toHaveBeenCalledTimes(4);

  stop();
  await vi.advanceTimersByTimeAsync(liveRefreshIntervalMs * 2);
  expect(refresh).toHaveBeenCalledTimes(4);
  expect(visibility.stopped()).toBe(true);
});

it('skips a visible-again refresh right after the last one, as when the native shell reports its first state', async () => {
  const refresh = vi.fn(async (_signal: AbortSignal) => {});
  const visibility = visibilityDriver(false);
  startLiveRefresh({ refresh, watchVisibility: visibility.watch });

  await vi.advanceTimersByTimeAsync(visibleAgainQuietMs - 1);
  visibility.set(true);
  expect(refresh).not.toHaveBeenCalled();

  visibility.set(false);
  await vi.advanceTimersByTimeAsync(visibleAgainQuietMs);
  visibility.set(true);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('never overlaps refreshes, aborts the running one when hidden or stopped, and keeps polling after a failure', async () => {
  const signals: AbortSignal[] = [];
  let finish: (() => void) | undefined;

  const refresh = vi.fn((signal: AbortSignal) => {
    signals.push(signal);

    return new Promise<void>((resolve, reject) => {
      finish = resolve;
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    });
  });

  const visibility = visibilityDriver(true);
  const stop = startLiveRefresh({ refresh, watchVisibility: visibility.watch });

  await vi.advanceTimersByTimeAsync(liveRefreshIntervalMs * 3);
  expect(refresh).toHaveBeenCalledTimes(1);

  visibility.set(false);
  expect(signals[0].aborted).toBe(true);

  await vi.advanceTimersByTimeAsync(visibleAgainQuietMs);
  visibility.set(true);
  expect(refresh).toHaveBeenCalledTimes(2);
  finish?.();
  await vi.advanceTimersByTimeAsync(0);

  refresh.mockRejectedValueOnce(new Error('synthetic read failure'));
  await vi.advanceTimersByTimeAsync(liveRefreshIntervalMs);
  expect(refresh).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(liveRefreshIntervalMs);
  expect(refresh).toHaveBeenCalledTimes(4);

  stop();
  expect(refresh.mock.calls[3][0].aborted).toBe(true);
});
