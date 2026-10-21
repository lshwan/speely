import { abortScope } from './abort-scope';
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

/** Parse a response body; a non-JSON page (proxy error, captive portal) becomes an uncertain 502 whatever its status. */
function parseResponseJson(text: string, status: number, method: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiClientError(
      unreadableResponseMessage + (method === 'GET' ? '' : uncertainWriteNotice),
      502,
      { status },
    );
  }
}

function serverErrorMessage(json: unknown): string | undefined {
  if (typeof json !== 'object' || json === null || !('error' in json)) return undefined;
  return typeof json.error === 'string' ? json.error : undefined;
}

export async function api<T = unknown>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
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
    });

    signal?.throwIfAborted();
    const json =
      typeof response.data === 'string'
        ? parseResponseJson(response.data, response.status, method)
        : response.data;

    if (response.status < 200 || response.status >= 300) {
      const fallback = json?.error ?? '연결을 확인하고 다시 시도하세요.';
      const retry = Object.entries(response.headers ?? {}).find(
        ([key]) => key.toLowerCase() === 'retry-after',
      )?.[1];
      throw new ApiClientError(
        response.status === 429 ? rateLimitMessage(retry, fallback) : fallback,
        response.status,
        json,
      );
    }

    return json as T;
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
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'x-csrf-token': csrf } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const json = parseResponseJson(await response.text(), response.status, method);

    if (!response.ok) {
      const fallback = serverErrorMessage(json) ?? '연결을 확인하고 다시 시도하세요.';
      throw new ApiClientError(
        response.status === 429
          ? rateLimitMessage(response.headers.get('retry-after'), fallback)
          : fallback,
        response.status,
        json,
      );
    }

    return json as T;
  } catch (error) {
    // A timeout does not prove that a write failed on the server. Keep it in
    // the uncertain-error class so exact-request outbox recovery remains intact.
    if (timedOut)
      throw new ApiClientError(
        '응답을 기다리는 시간이 길어졌어요. 연결을 확인하고 다시 시도하세요.',
        504,
      );

    if (error instanceof TypeError)
      throw new ApiClientError(
        '서버에 연결하지 못했어요. 연결을 확인한 뒤 다시 시도하세요.' +
          (method === 'GET' ? '' : uncertainWriteNotice),
        0,
      );

    throw error;
  } finally {
    clearTimeout(timer);
    scope.dispose();
  }
}

/** GET a response and check it against its shared contract before the UI uses it. */
export async function apiGet<Schema extends z.ZodType>(
  schema: Schema,
  path: string,
  signal?: AbortSignal,
): Promise<z.infer<Schema>> {
  const parsed = schema.safeParse(await api<unknown>(path, 'GET', undefined, signal));
  if (!parsed.success)
    throw new ApiClientError(
      '서버 응답을 확인하지 못했어요. 앱을 새로고침한 뒤 다시 시도하세요.',
      502,
      parsed.error.issues,
    );
  return parsed.data;
}
