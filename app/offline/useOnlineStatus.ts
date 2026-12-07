import { useSyncExternalStore } from 'react';

function subscribeToConnectivity(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);

  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

function readOnline(): boolean {
  return navigator.onLine;
}

/** Whether the browser reports a network connection; `false` only when it knows there is none. */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribeToConnectivity, readOnline, () => true);
}
