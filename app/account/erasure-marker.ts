const erasureMarkerKey = 'speely-account-erasure-owner';
const erasureHandoffEvent = 'speely-account-erasure';
const erasureFinishedEvent = 'speely-erasure-finished';

/** The account whose local erasure started and has not finished; a reload resumes it. */
export function erasingAccountOwner(): string | null {
  return localStorage.getItem(erasureMarkerKey);
}

export function markAccountErasure(ownerId: string): void {
  localStorage.setItem(erasureMarkerKey, ownerId);
}

/** Records the erasure durably, then asks the open app to start it. */
export function handOffAccountErasure(ownerId: string): void {
  // The mark must land before the event: a reload in between still resumes local erasure.
  markAccountErasure(ownerId);
  window.dispatchEvent(new CustomEvent(erasureHandoffEvent, { detail: ownerId }));
}

export function finishAccountErasure(): void {
  localStorage.removeItem(erasureMarkerKey);
  window.dispatchEvent(new Event(erasureFinishedEvent));
}

export function watchAccountErasureHandoff(receive: (ownerId: string) => void): () => void {
  const listener = (event: Event) => {
    if (event instanceof CustomEvent && typeof event.detail === 'string') receive(event.detail);
  };

  window.addEventListener(erasureHandoffEvent, listener);
  return () => window.removeEventListener(erasureHandoffEvent, listener);
}

export function watchAccountErasureFinished(receive: () => void): () => void {
  window.addEventListener(erasureFinishedEvent, receive);
  return () => window.removeEventListener(erasureFinishedEvent, receive);
}
