import { setTimeout as delay } from 'node:timers/promises';

/** Waits; resolves false as soon as the signal aborts, and lets any other failure propagate. */
export async function waitUnlessStopped(delayMs: number, signal: AbortSignal): Promise<boolean> {
  try {
    await delay(delayMs, undefined, { signal });
    return true;
  } catch (error) {
    if (signal.aborted) return false;
    throw error;
  }
}
