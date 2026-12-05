import { useEffect, useEffectEvent } from 'react';
import { listenForSessionRefusal } from './session-refusal';

/** Calls back whenever any request's session was refused by the server, wherever in the app it was made. */
export function useSessionRefusal(onRefused: () => void): void {
  const handleRefused = useEffectEvent(onRefused);
  useEffect(() => listenForSessionRefusal(() => handleRefused()), []);
}
