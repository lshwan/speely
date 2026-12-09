const droppedConnectionPatterns: readonly RegExp[] = [
  /Client network socket disconnected before secure TLS connection was established/,
  /\bECONNRESET\b/,
  /\bECONNREFUSED\b/,
  /\bEAI_AGAIN\b/,
  /\bENOTFOUND\b/,
  /\bsocket hang up\b/,
];
const connectionAttempts = 3;
const connectionBackoffMs = 1000;

/** The request failed at the connection, with no HTTP answer: closed before TLS, reset, refused or unresolved. */
export function isDroppedConnection(error: unknown): boolean {
  return (
    error instanceof Error && droppedConnectionPatterns.some(pattern => pattern.test(error.message))
  );
}

function firstLine(error: Error): string {
  return error.message.split('\n', 1)[0];
}

/** Send again after a short pause when the connection dropped; any HTTP answer, a refusal included, is returned. */
export async function survivingDroppedConnections<Answer>(
  send: () => Promise<Answer>,
): Promise<Answer> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof Error) || !isDroppedConnection(error)) throw error;
      if (attempt === connectionAttempts)
        throw new Error(`${firstLine(error)} (connection dropped on all ${attempt} attempts)`, {
          cause: error,
        });
      console.warn(
        `Connection dropped on attempt ${attempt} of ${connectionAttempts}, retrying: ${firstLine(error)}`,
      );
      await new Promise(resolve => setTimeout(resolve, connectionBackoffMs * attempt));
    }
  }
}
