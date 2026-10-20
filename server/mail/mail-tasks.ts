// Bounded, ephemeral delivery tasks. An interrupted delivery is not retried:
// callers revoke its token and users can request a fresh link after cooldown.
export class MailTasks {
  private tasks = new Map<Promise<void>, () => void>();
  private closed = false;
  constructor(
    private timeoutMs = 10_000,
    private capacity = 20,
  ) {}

  get available() {
    return !this.closed && this.tasks.size < this.capacity;
  }

  start(deliver: (signal: AbortSignal) => Promise<void>, failed: () => void) {
    if (!this.available) return false;
    const controller = new AbortController();
    let cancel!: () => void;

    const cancelled = new Promise<never>((_resolve, reject) => {
      cancel = () => {
        controller.abort();
        reject(new Error('Delivery interrupted'));
      };
    });

    const timer = setTimeout(() => cancel(), this.timeoutMs);

    // Defer adapter invocation until the caller has installed task bookkeeping.
    const task = Promise.race([
      Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return deliver(controller.signal);
      }),
      cancelled,
    ])
      .catch(() => {
        failed();
      })
      .finally(() => {
        clearTimeout(timer);
        this.tasks.delete(task);
      });

    this.tasks.set(task, cancel);
    // A cleanup failure must not turn into an unhandled rejection or leak secrets.
    void task.catch(() => {});
    return true;
  }

  async close() {
    this.closed = true;
    for (const cancel of this.tasks.values()) cancel();
    await Promise.allSettled(this.tasks.keys());
  }
}
