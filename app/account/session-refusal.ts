const sessionRefusedEvent = 'speely-session-refused';

const signInPath = '/auth/login';

/** Any 401 but a refused sign-in means the server no longer holds this device's session. */
export function announceIfSessionRefused(path: string, status: number): void {
  if (status === 401 && path !== signInPath) window.dispatchEvent(new Event(sessionRefusedEvent));
}

export function listenForSessionRefusal(listener: () => void): () => void {
  window.addEventListener(sessionRefusedEvent, listener);
  return () => window.removeEventListener(sessionRefusedEvent, listener);
}
