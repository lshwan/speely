// Explicit disposal keeps completed operations from retaining parent signals.
// Older Android WebViews do not implement AbortSignal.any.
export function abortScope(signals: readonly (AbortSignal | undefined)[], timeoutMs?: number) {
  const controller = new AbortController();
  const listeners: (() => void)[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const dispose = () => {
    clearTimeout(timer);
    for (const remove of listeners.splice(0)) remove();
  };

  const abort = (reason: unknown) => {
    controller.abort(reason);
    dispose();
  };

  for (const signal of signals) {
    if (!signal) continue;

    if (signal.aborted) {
      abort(signal.reason);
      break;
    }

    const forward = () => abort(signal.reason);
    signal.addEventListener('abort', forward, { once: true });
    listeners.push(() => signal.removeEventListener('abort', forward));
  }

  if (timeoutMs !== undefined && !controller.signal.aborted)
    timer = setTimeout(
      () => abort(new DOMException('Operation timed out', 'TimeoutError')),
      timeoutMs,
    );

  return { signal: controller.signal, dispose };
}
