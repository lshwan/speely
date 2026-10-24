import type { APIRequestContext, APIResponse, BrowserContext, TestInfo } from '@playwright/test';
import {
  createdIdsAnnotation,
  webTraceIdsAnnotation,
} from '../../../scripts/device/run-log-records';
import { traceIdHeader } from '../../../server/telemetry/request-telemetry';

const traceIdPattern = /^[0-9a-f]{32}$/;

/** A response as both a page and the API request client report it. */
type AnsweredResponse = { url: () => string; headers: () => Record<string, string> };

/**
 * What finds a case's records in Cloud Logging after the run: the trace ids the deployment answered its requests
 * with and the accounts it made. They stay in the case's annotations, so in reports/; nothing reaches the server.
 */
export type CaseTraces = {
  recordResponse: (response: AnsweredResponse) => void;
  recordAccountId: (accountId: string) => void;
};

/** One case's traces; `annotate` writes them to its result once the case and its clean-up are over. */
export function caseTraces(
  origin: string,
): CaseTraces & { annotate: (testInfo: Pick<TestInfo, 'annotations'>) => void } {
  const traceIds = new Set<string>();
  const accountIds = new Set<string>();
  return {
    recordResponse: response => {
      if (new URL(response.url()).origin !== origin) return;
      const headers = response.headers();
      // The CDN replays a cached file's headers, trace id included, from whichever request first filled it.
      if (headers.age !== undefined) return;
      const traceId = headers[traceIdHeader];
      if (traceId !== undefined && traceIdPattern.test(traceId)) traceIds.add(traceId);
    },
    recordAccountId: accountId => accountIds.add(accountId),
    annotate: testInfo => {
      if (traceIds.size > 0)
        testInfo.annotations.push({
          type: webTraceIdsAnnotation,
          description: [...traceIds].join(' '),
        });
      if (accountIds.size > 0)
        testInfo.annotations.push({
          type: createdIdsAnnotation,
          description: [...accountIds].join(' '),
        });
    },
  };
}

/** Every page of the context: its loads, static files and API calls. */
export function watchContextTraces(context: BrowserContext, traces: CaseTraces): void {
  context.on('response', response => {
    // A service worker's answer repeats the trace id of the request it once cached.
    if (!response.fromServiceWorker()) traces.recordResponse(response);
  });
}

/** The deployment a case's API calls go to, and where their traces are kept. */
export type TracedOrigin = { origin: string; traces: CaseTraces };

/** The API client methods the cases use, each response's trace kept. */
export type TracedApi = Pick<APIRequestContext, 'get' | 'head' | 'post' | 'put' | 'dispose'>;

/** An API request context, such as `page.request` or a cookie-less one, whose responses the case's traces keep. */
export function tracedApi(context: APIRequestContext, traces: CaseTraces): TracedApi {
  const kept = async (sent: Promise<APIResponse>): Promise<APIResponse> => {
    const response = await sent;
    traces.recordResponse(response);
    return response;
  };
  return {
    get: (url, options) => kept(context.get(url, options)),
    head: (url, options) => kept(context.head(url, options)),
    post: (url, options) => kept(context.post(url, options)),
    put: (url, options) => kept(context.put(url, options)),
    dispose: options => context.dispose(options),
  };
}
