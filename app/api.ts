import { abortScope } from './abort-scope';
import { announceIfSessionRefused } from './account/session-refusal';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { rateLimitMessage } from '../domain/retry-after';
import type { z } from 'zod';

let csrf = '';

export class ApiClientError extends Error {
  constructor(
    message: string,
    public status: number,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function setCsrf(token: string) {
  csrf = token;
}

const unreadableResponseMessage = '서버 응답을 읽지 못했어요. 연결을 확인하고 다시 시도하세요.';

const uncertainWriteNotice = ' 저장 요청이 처리됐는지는 아직 확인할 수 없어요.';

const unreachableMessage = '서버에 연결하지 못했어요. 연결을 확인한 뒤 다시 시도하세요.';

const offlineMessage = '인터넷에 연결되어 있지 않아요. 연결을 확인한 뒤 다시 시도하세요.';

const timeoutMessage = '응답을 기다리는 시간이 길어졌어요. 연결을 확인하고 다시 시도하세요.';

const serverRefusalFallback = '연결을 확인하고 다시 시도하세요.';

/** POST routes that only read or ask Jev: a lost reply cannot have saved anything. */
const readOnlyPostPath =
  /^\/(categories\/suggest|extraction\/(read|columns)|model-download-ticket|groups\/[^/]+\/(chat|query|design\/(guard|review)))$/;

type RequestLine = { path: string; method: string };

function mayChangeData({ path, method }: RequestLine): boolean {
  if (method === 'GET') return false;
  return !(method === 'POST' && readOnlyPostPath.test(path));
}

function writeNotice(request: RequestLine): string {
  return mayChangeData(request) ? uncertainWriteNotice : '';
}

/** The transport's own error text (addresses, platform wording) never reaches the screen. */
function unreachableError(request: RequestLine): ApiClientError {
  const message = globalThis.navigator?.onLine === false ? offlineMessage : unreachableMessage;
  return new ApiClientError(message + writeNotice(request), 0);
}

/** Parse a response body; a non-JSON page (proxy error, captive portal) becomes an uncertain 502 whatever its status. */
function parseResponseJson(text: string, status: number, request: RequestLine): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiClientError(unreadableResponseMessage + writeNotice(request), 502, { status });
  }
}

/** The server's trace id for this request; its first 8 characters find the request in Cloud Logging. */
const traceIdHeader = 'x-trace-id';

const traceIdFormat = /^[0-9a-f]{32}$/;

/** Shell kind and app version, so a server log line says which build sent the request. */
function clientDescription(): string {
  const kind = Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web';
  return `${kind}/${import.meta.env.VITE_APP_VERSION ?? '0.0.0'}`;
}

/** Server failures carry a short reference support can look up; refusals the user can act on stay as they are. */
function withErrorReference(message: string, status: number, traceId: string | null): string {
  if (status < 500 || !traceId || !traceIdFormat.test(traceId)) return message;
  return `${message} (오류 번호 ${traceId.slice(0, 8)})`;
}

function serverErrorMessage(json: unknown): string | undefined {
  if (typeof json !== 'object' || json === null || !('error' in json)) return undefined;
  return typeof json.error === 'string' ? json.error : undefined;
}

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type ApiCall = { path: string; method: HttpMethod; body?: unknown; signal?: AbortSignal };

export type ApiReply = { body: unknown; traceId: string | null };

async function send(call: ApiCall): Promise<ApiReply> {
  const { path, method, body, signal } = call;
  signal?.throwIfAborted();

  if (Capacitor.isNativePlatform()) {
    const origin = import.meta.env.VITE_API_ORIGIN as string | undefined;
    if (!origin) throw new ApiClientError('이 빌드의 서버 연결을 준비 중입니다.', 503);
    const parsed = new URL(origin);
    const localDebug =
      import.meta.env.MODE === 'native-debug' &&
      parsed.protocol === 'http:' &&
      ['127.0.0.1', '10.0.2.2'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !localDebug)
      throw new ApiClientError('안전한 서버 주소가 필요합니다.', 503);
    // Android HttpURLConnection assigns form content type to an empty POST.
    // Send an explicit JSON object so Fastify receives the same no-argument action.
    // Capacitor iOS uses connectTimeout as URLRequest.timeoutInterval, including
    // time awaiting the response. AI routes need the server inference allowance.
    const nativeBody =
      body === undefined && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? {} : body;

    const response = await CapacitorHttp.request({
      url: `${origin.replace(/\/$/, '')}/api${path}`,
      method,
      headers: {
        Origin: Capacitor.getPlatform() === 'ios' ? 'capacitor://localhost' : 'https://localhost',
        'x-speely-client': clientDescription(),
        ...(nativeBody !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'x-csrf-token': csrf } : {}),
      },
      ...(nativeBody !== undefined ? { data: nativeBody } : {}),
      responseType: 'json',
      connectTimeout:
        path === '/categories/suggest'
          ? 30000
          : Capacitor.getPlatform() === 'ios' && /\/(design|chat)$/.test(path)
            ? 120000
            : 15000,
      readTimeout: 120000,
    }).catch(() => {
      signal?.throwIfAborted();
      throw unreachableError(call);
    });

    signal?.throwIfAborted();
    const json =
      typeof response.data === 'string'
        ? parseResponseJson(response.data, response.status, call)
        : response.data;

    const header = (name: string) =>
      Object.entries(response.headers ?? {}).find(([key]) => key.toLowerCase() === name)?.[1];
    const traceId = header(traceIdHeader) ?? null;

    if (response.status < 200 || response.status >= 300) {
      announceIfSessionRefused(path, response.status);
      const fallback = serverErrorMessage(json) ?? serverRefusalFallback;
      throw new ApiClientError(
        withErrorReference(
          response.status === 429 ? rateLimitMessage(header('retry-after'), fallback) : fallback,
          response.status,
          traceId,
        ),
        response.status,
        json,
      );
    }

    return { body: json, traceId };
  }

  const controller = new AbortController();
  const timeout = /\/(design|chat)$/.test(path) ? 120000 : method === 'GET' ? 15000 : 30000;
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeout);

  const scope = abortScope([signal, controller.signal]);

  try {
    const response = await fetch(`/api${path}`, {
      method,
      credentials: 'include',
      signal: scope.signal,
      headers: {
        'x-speely-client': clientDescription(),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'x-csrf-token': csrf } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const json = parseResponseJson(await response.text(), response.status, call);

    if (!response.ok) {
      announceIfSessionRefused(path, response.status);
      const fallback = serverErrorMessage(json) ?? serverRefusalFallback;
      throw new ApiClientError(
        withErrorReference(
          response.status === 429
            ? rateLimitMessage(response.headers.get('retry-after'), fallback)
            : fallback,
          response.status,
          response.headers.get(traceIdHeader),
        ),
        response.status,
        json,
      );
    }

    return { body: json, traceId: response.headers.get(traceIdHeader) };
  } catch (error) {
    // A timeout does not prove that a write failed on the server. Keep it in
    // the uncertain-error class so exact-request outbox recovery remains intact.
    if (timedOut) throw new ApiClientError(timeoutMessage + writeNotice(call), 504);

    if (error instanceof TypeError) throw unreachableError(call);

    throw error;
  } finally {
    clearTimeout(timer);
    scope.dispose();
  }
}

const unconfirmedResponseMessage = '서버 응답을 확인하지 못했어요.';

const refreshAndRetryNotice = ' 앱을 새로고침한 뒤 다시 시도하세요.';

/** A reply that breaks its contract: never the zod text, and a write may still have been saved. */
function contractMismatchError(call: ApiCall, reply: ApiReply, issues: unknown): ApiClientError {
  const notice = mayChangeData(call) ? uncertainWriteNotice : refreshAndRetryNotice;
  return new ApiClientError(
    withErrorReference(unconfirmedResponseMessage + notice, 502, reply.traceId),
    502,
    issues,
  );
}

/** Check a reply against its shared contract before the UI uses it. */
export function checkedReply<Schema extends z.ZodType>(
  schema: Schema,
  call: ApiCall,
  reply: ApiReply,
): z.output<Schema> {
  const parsed = schema.safeParse(reply.body);
  if (!parsed.success) throw contractMismatchError(call, reply, parsed.error.issues);
  return parsed.data;
}

async function sendChecked<Schema extends z.ZodType>(
  schema: Schema,
  call: ApiCall,
): Promise<z.output<Schema>> {
  return checkedReply(schema, call, await send(call));
}

/** GET a response and check it against its shared contract before the UI uses it. */
export function apiGet<Schema extends z.ZodType>(
  schema: Schema,
  path: string,
  signal?: AbortSignal,
): Promise<z.output<Schema>> {
  return sendChecked(schema, { path, method: 'GET', signal });
}

export type ApiWrite = {
  method: Exclude<HttpMethod, 'GET'>;
  body?: unknown;
  signal?: AbortSignal;
};

/** Send a request with a body and check the reply against its shared contract. */
export function apiSend<Schema extends z.ZodType>(
  schema: Schema,
  path: string,
  write: ApiWrite,
): Promise<z.output<Schema>> {
  return sendChecked(schema, { path, ...write });
}
