export const liveRefreshIntervalMs = 30_000;

/** A visible-again event this soon after the last refresh (startup, a quick app switch) adds nothing. */
export const visibleAgainQuietMs = 2_000;

type LiveRefreshOptions = {
  refresh: (signal: AbortSignal) => Promise<void>;
  watchVisibility: (receive: (visible: boolean) => void) => () => void;
  now?: () => number;
};

/** Refresh when the app becomes visible again and every 30 s while it stays visible; returns the stop function. */
export function startLiveRefresh({
  refresh,
  watchVisibility,
  now = Date.now,
}: LiveRefreshOptions): () => void {
  let visible = false,
    stopped = false,
    lastStartedAt = now(),
    timer: ReturnType<typeof setInterval> | undefined,
    running: AbortController | undefined;

  const run = () => {
    if (stopped || !visible || running) return;
    const controller = new AbortController();
    running = controller;
    lastStartedAt = now();

    // refresh reports its own failures to the screen; a failed tick waits for the next one.
    void refresh(controller.signal)
      .catch(() => {})
      .finally(() => {
        if (running === controller) running = undefined;
      });
  };

  const cancelRunning = () => {
    running?.abort();
    running = undefined;
  };

  const stopWatching = watchVisibility(next => {
    if (stopped || next === visible) return;
    visible = next;
    clearInterval(timer);
    timer = undefined;

    if (!visible) {
      cancelRunning();
      return;
    }

    if (now() - lastStartedAt >= visibleAgainQuietMs) run();
    timer = setInterval(run, liveRefreshIntervalMs);
  });

  return () => {
    stopped = true;
    clearInterval(timer);
    cancelRunning();
    stopWatching();
  };
}
