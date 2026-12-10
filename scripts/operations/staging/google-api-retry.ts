/** A Google API's answer that was not OK, by its HTTP status and any wait it named. */
export class GoogleApiAnswerError extends Error {
  readonly status: number;

  readonly retryAfterSeconds: number | undefined;

  constructor(options: { api: string; status: number; retryAfterSeconds?: number }) {
    super(`${options.api} answered ${String(options.status)}`);
    this.status = options.status;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export type RetryClock = {
  readonly now: () => number;
  readonly sleep: (waitMs: number) => Promise<void>;
};

const systemClock: RetryClock = {
  now: () => Date.now(),
  sleep: waitMs => new Promise(resolve => setTimeout(resolve, waitMs)),
};

const firstBackoffMs = 5000;

const longestBackoffMs = 60000;

// A Retry-After of 0 would otherwise resend at once into the same limit until the deadline.
const shortestRetryAfterSeconds = 1;

/** How long a one-shot read keeps retrying transient answers before it fails. */
export const transientReadBoundMs = 3 * 60 * 1000;

const retryAfterSecondsPattern = /^\d{1,5}$/;

const gcloudAnswerCodePattern = /"code": (\d{3}),/;

/** Seconds a Retry-After header names; undefined when absent or not whole seconds. */
export function retryAfterSeconds(header: string | null): number | undefined {
  const trimmed = header?.trim() ?? '';
  return retryAfterSecondsPattern.test(trimmed) ? Number(trimmed) : undefined;
}

function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function isTransient(error: unknown): error is GoogleApiAnswerError {
  return error instanceof GoogleApiAnswerError && isTransientStatus(error.status);
}

/** The HTTP status a failed `gcloud` call reports Google answered, from the error body gcloud prints. */
function gcloudAnswerStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('stderr' in error)) return undefined;
  const { stderr } = error;
  if (typeof stderr !== 'string') return undefined;
  const code = gcloudAnswerCodePattern.exec(stderr)?.[1];
  return code === undefined ? undefined : Number(code);
}

/**
 * Runs a `gcloud` call, turning a 429 or 5xx answer it reports into a GoogleApiAnswerError that
 * retryTransientAnswers retries. Any other failure keeps gcloud's own error and its message.
 */
export async function classifyGcloudFailure<Found>(
  api: string,
  run: () => Promise<Found>,
): Promise<Found> {
  try {
    return await run();
  } catch (error) {
    const status = gcloudAnswerStatus(error);
    if (status === undefined || !isTransientStatus(status)) throw error;
    throw new GoogleApiAnswerError({ api, status });
  }
}

function backoffMs(error: GoogleApiAnswerError, attempt: number): number {
  if (error.retryAfterSeconds !== undefined)
    return Math.max(error.retryAfterSeconds, shortestRetryAfterSeconds) * 1000;
  return Math.min(firstBackoffMs * 2 ** (attempt - 1), longestBackoffMs);
}

/**
 * Runs a read, retrying a 429 or 5xx answer after its Retry-After or a doubling backoff while the next
 * attempt still starts before the deadline. Any other failure, and the last transient one, is thrown.
 * Only for reads: a write Google may have applied before failing is never sent again here.
 */
export async function retryTransientAnswers<Found>(
  read: () => Promise<Found>,
  bound: { readonly label: string; readonly deadlineMs: number; readonly clock?: RetryClock },
): Promise<Found> {
  const clock = bound.clock ?? systemClock;
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (!isTransient(error)) throw error;
      const waitMs = backoffMs(error, attempt);
      if (clock.now() + waitMs > bound.deadlineMs) throw error;
      console.warn(
        `${bound.label}: ${error.message}; retry ${String(attempt)} in ${String(Math.ceil(waitMs / 1000))}s`,
      );
      await clock.sleep(waitMs);
    }
  }
}
