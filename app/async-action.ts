import { failureMessage } from '../domain/failure-message';

export type AsyncActionState =
  { type: 'idle' } | { type: 'running' } | { type: 'failed'; message: string };

export const idleAction: AsyncActionState = Object.freeze({ type: 'idle' });

/** Hears every start and end, even after the host disconnects, so a parent's busy flag never sticks. */
export type RunningListener = (running: boolean) => void;

export type AsyncAction = {
  /** Runs the action unless one is already running; a throw becomes the failure it shows. */
  run: (action: () => Promise<void>, onRunningChange?: RunningListener) => Promise<void>;
  /** Shows a failure now, or when the running action ends. */
  fail: (message: string) => void;
  clear: () => void;
  /** Lets state reach the host until the returned disconnect is called. */
  connect: () => () => void;
};

export function createAsyncAction(publishState: (state: AsyncActionState) => void): AsyncAction {
  let running = false;
  let connected = true;
  let pendingFailure: string | undefined;

  function publish(state: AsyncActionState) {
    if (connected) publishState(state);
  }

  function settled(): AsyncActionState {
    return pendingFailure === undefined ? idleAction : { type: 'failed', message: pendingFailure };
  }

  async function run(action: () => Promise<void>, onRunningChange?: RunningListener) {
    if (running) return;
    running = true;
    pendingFailure = undefined;
    onRunningChange?.(true);
    publish({ type: 'running' });

    try {
      await action();
    } catch (error) {
      pendingFailure = failureMessage(error);
    } finally {
      running = false;
      onRunningChange?.(false);
      publish(settled());
    }
  }

  function fail(message: string) {
    pendingFailure = message;
    if (!running) publish(settled());
  }

  function clear() {
    pendingFailure = undefined;
    if (!running) publish(idleAction);
  }

  function connect() {
    connected = true;
    return () => {
      connected = false;
    };
  }

  return { run, fail, clear, connect };
}
