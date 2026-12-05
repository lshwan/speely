import { expect, test } from 'vitest';
import { z } from 'zod';
import { ApiClientError } from '../../app/api';
import { createAsyncAction, type AsyncActionState } from '../../app/async-action';
import { genericFailureMessage } from '../../domain/failure-message';

function watchedAction() {
  const states: AsyncActionState[] = [];
  const runningChanges: boolean[] = [];
  const action = createAsyncAction(state => states.push(state));
  const reportRunning = (running: boolean) => runningChanges.push(running);
  const run = (task: () => Promise<void>) => action.run(task, reportRunning);
  return { action, run, states, runningChanges, latest: () => states.at(-1) };
}

function deferred() {
  let resolve = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<void>((settle, refuse) => {
    resolve = settle;
    reject = refuse;
  });
  return { promise, resolve: () => resolve(), reject: (reason: unknown) => reject(reason) };
}

test('runs one action at a time and settles back to idle', async () => {
  const { run, states, runningChanges } = watchedAction();
  const first = deferred();
  let secondRan = false;

  const running = run(() => first.promise);
  await run(async () => {
    secondRan = true;
  });
  expect(secondRan).toBe(false);
  expect(states).toEqual([{ type: 'running' }]);

  first.resolve();
  await running;
  expect(states).toEqual([{ type: 'running' }, { type: 'idle' }]);
  expect(runningChanges).toEqual([true, false]);
});

test.each([
  {
    thrown: new ApiClientError('서버에 연결하지 못했어요. 연결을 확인한 뒤 다시 시도하세요.', 0),
    shown: '서버에 연결하지 못했어요. 연결을 확인한 뒤 다시 시도하세요.',
  },
  {
    thrown: new Error('다른 화면에서 초안이 바뀌었어요.'),
    shown: '다른 화면에서 초안이 바뀌었어요.',
  },
  { thrown: z.string().safeParse(1).error, shown: genericFailureMessage },
  { thrown: 'a thrown string', shown: genericFailureMessage },
  { thrown: new Error(''), shown: genericFailureMessage },
])('shows $shown when an action throws', async ({ thrown, shown }) => {
  const { action, latest } = watchedAction();

  await action.run(() => Promise.reject(thrown));

  expect(latest()).toEqual({ type: 'failed', message: shown });
});

test('a failure reported while running shows when the action ends, and a new run clears it', async () => {
  const { action, states, latest } = watchedAction();

  await action.run(async () => {
    action.fail('새 비밀번호가 서로 달라요.');
    expect(states).toEqual([{ type: 'running' }]);
  });
  expect(latest()).toEqual({ type: 'failed', message: '새 비밀번호가 서로 달라요.' });

  await action.run(async () => {});
  expect(latest()).toEqual({ type: 'idle' });
});

test('fail and clear outside a run apply at once', () => {
  const { action, states } = watchedAction();

  action.fail('인증 상태를 확인하지 못했어요.');
  action.clear();

  expect(states).toEqual([
    { type: 'failed', message: '인증 상태를 확인하지 못했어요.' },
    { type: 'idle' },
  ]);
});

test('a result that lands after the host disconnects is dropped, but the running flag still ends', async () => {
  const { action, run, states, runningChanges } = watchedAction();
  const disconnect = action.connect();
  const pending = deferred();

  const running = run(() => pending.promise);
  disconnect();
  pending.reject(new Error('늦게 도착한 실패'));
  await running;

  expect(states).toEqual([{ type: 'running' }]);
  expect(runningChanges).toEqual([true, false]);
});
