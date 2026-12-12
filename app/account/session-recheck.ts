/** Waits before each automatic session check while the server is unreachable; after the last, only a reconnect, the foreground or a tap checks again. */
export const sessionRecheckDelaysMs: ReadonlyArray<number> = Object.freeze([
  1000, 2000, 4000, 8000, 15000, 30000, 30000, 30000,
]);
