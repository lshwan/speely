// A provider must propagate the signal to its network client. Timeout bounds
// our wait even if the provider ignores cancellation; it cannot unsend a mail.
export async function withMailDeadline(
  deliver: (signal: AbortSignal) => Promise<void>,
  timeoutMs = 10_000,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    await Promise.race([
      Promise.resolve().then(() => deliver(controller.signal)),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('Mail delivery timed out'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
