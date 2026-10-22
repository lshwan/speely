import { sessionCookieName } from '../../../server/auth/sessions';
import type { SampleRecorder } from './load-metrics';

/**
 * How the target learns the client address. `simulated`: the load generator stands in for the
 * load balancer and appends one synthetic client address per virtual user, so the target must
 * trust the generator (SPEELY_TRUST_PROXY). `real`: no header; every user shares the generator's address.
 */
export type ClientAddressMode = 'simulated' | 'real';

export type LoadTarget = {
  origin: string;
  requestOrigin: string;
  clientAddresses: ClientAddressMode;
};

export type LoadResponse = { status: number; body: unknown; retryAfterSeconds: number | undefined };

type RequestOptions = {
  route: string;
  path: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Extra X-Forwarded-For entries the client itself sent, left of the address the proxy appends. */
  spoofedForwardedFor?: string;
};

export type SessionClient = {
  request: (options: RequestOptions) => Promise<LoadResponse>;
  setCsrf: (csrf: string) => void;
};

/** Requests that take longer than this are cut off and counted as network errors. */
const requestTimeoutMs = 30_000;

const benchmarkNetworkSize = 2 ** 17;

/** A distinct address in 198.18.0.0/15 (RFC 2544 benchmarking) for each virtual user. */
export function syntheticClientAddress(userNumber: number): string {
  const offset = userNumber % benchmarkNetworkSize;
  return `198.${18 + Math.floor(offset / 65536)}.${Math.floor(offset / 256) % 256}.${offset % 256}`;
}

function forwardedForHeader(
  target: LoadTarget,
  clientAddress: string,
  spoofed: string | undefined,
): string | undefined {
  switch (target.clientAddresses) {
    case 'simulated':
      return spoofed ? `${spoofed}, ${clientAddress}` : clientAddress;
    case 'real':
      return spoofed;
    default: {
      const unreachable: never = target.clientAddresses;
      return unreachable;
    }
  }
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === '') return undefined;

  try {
    return JSON.parse(text);
  } catch {
    // Non-JSON bodies (a proxy's error page) are counted by status only.
    return undefined;
  }
}

function retryAfterSeconds(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  const seconds = header === null ? NaN : Number(header);
  return Number.isFinite(seconds) ? seconds : undefined;
}

/** One signed-in device: its own cookie, CSRF token and client address; every request is timed. */
export function createSessionClient(options: {
  target: LoadTarget;
  clientAddress: string;
  recorder: SampleRecorder | undefined;
}): SessionClient {
  const { target, clientAddress, recorder } = options;
  let cookie = '';
  let csrf = '';

  const request = async ({
    route,
    path,
    method = 'GET',
    body,
    spoofedForwardedFor,
  }: RequestOptions): Promise<LoadResponse> => {
    const forwardedFor = forwardedForHeader(target, clientAddress, spoofedForwardedFor);
    const headers: Record<string, string> = {
      origin: target.requestOrigin,
      ...(cookie ? { cookie } : {}),
      ...(method !== 'GET' && csrf ? { 'x-csrf-token': csrf } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(forwardedFor ? { 'x-forwarded-for': forwardedFor } : {}),
    };
    const startedAt = performance.now();

    try {
      const response = await fetch(new URL(path, target.origin), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      const parsed = await readBody(response);
      recorder?.record({
        route,
        durationMs: performance.now() - startedAt,
        outcome: { type: 'response', status: response.status },
      });

      const sessionCookie = response.headers
        .getSetCookie()
        .map(setCookie => setCookie.split(';')[0] ?? '')
        .find(pair => pair.startsWith(`${sessionCookieName}=`));
      if (sessionCookie) cookie = sessionCookie;

      return {
        status: response.status,
        body: parsed,
        retryAfterSeconds: retryAfterSeconds(response),
      };
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      recorder?.record({
        route,
        durationMs: performance.now() - startedAt,
        outcome: { type: 'network-error' },
      });
      return { status: 0, body: undefined, retryAfterSeconds: undefined };
    }
  };

  return {
    request,
    setCsrf: next => {
      csrf = next;
    },
  };
}
