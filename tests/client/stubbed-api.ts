import { vi } from 'vitest';
import type { z } from 'zod';
import type * as Api from '../../app/api';
import type { ApiCall, ApiWrite } from '../../app/api';

/** A fake server: what a request to this path, method, body and signal would get back. */
type StubbedTransport = (
  ...request: [path: string, method: string, body?: unknown, signal?: AbortSignal]
) => Promise<unknown>;

/** Stands in for app/api: replies come from the transport and pass the same contract check as production. */
export async function stubbedApi(transport: StubbedTransport) {
  const actual = await vi.importActual<typeof Api>('../../app/api');

  async function reply<Schema extends z.ZodType>(schema: Schema, call: ApiCall) {
    const body = await transport(call.path, call.method, call.body, call.signal);
    return actual.checkedReply(schema, call, { body, traceId: null });
  }

  return {
    ApiClientError: actual.ApiClientError,
    apiGet: <Schema extends z.ZodType>(schema: Schema, path: string, signal?: AbortSignal) =>
      reply(schema, { path, method: 'GET', signal }),
    apiSend: <Schema extends z.ZodType>(schema: Schema, path: string, write: ApiWrite) =>
      reply(schema, { path, ...write }),
  };
}
