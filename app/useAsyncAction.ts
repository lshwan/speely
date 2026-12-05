import { useCallback, useEffect, useState } from 'react';
import {
  createAsyncAction,
  idleAction,
  type AsyncActionState,
  type RunningListener,
} from './async-action';

type AsyncActionOptions = { onRunningChange?: RunningListener };

export type AsyncActionHandle = {
  running: boolean;
  /** The failure to show, or '' when there is none. */
  failure: string;
  run: (action: () => Promise<void>) => Promise<void>;
  fail: (message: string) => void;
  clear: () => void;
};

/** One user action at a time with its running and failed states; late results after unmount are dropped. */
export function useAsyncAction({ onRunningChange }: AsyncActionOptions = {}): AsyncActionHandle {
  const [state, setState] = useState<AsyncActionState>(idleAction);
  const [action] = useState(() => createAsyncAction(setState));

  useEffect(() => action.connect(), [action]);

  const run = useCallback(
    (task: () => Promise<void>) => action.run(task, onRunningChange),
    [action, onRunningChange],
  );

  return {
    running: state.type === 'running',
    failure: state.type === 'failed' ? state.message : '',
    run,
    fail: action.fail,
    clear: action.clear,
  };
}
