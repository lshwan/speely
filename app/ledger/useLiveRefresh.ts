import { useEffect, useRef } from 'react';
import { startLiveRefresh } from './live-refresh';
import { watchAppVisibility } from '../native/app-visibility';

/** Keeps one ledger scope in step with other devices; an undefined scope pauses it. */
export function useLiveRefresh(
  scope: string | undefined,
  refresh: (signal: AbortSignal) => Promise<void>,
): void {
  const latestRefresh = useRef(refresh);

  useEffect(() => {
    latestRefresh.current = refresh;
  });

  useEffect(() => {
    if (!scope) return;
    return startLiveRefresh({
      refresh: signal => latestRefresh.current(signal),
      watchVisibility: watchAppVisibility,
    });
  }, [scope]);
}
