import type { z } from 'zod';
import type { ApiWrite } from '../../app/api';

/** A fake server: what a request to this path, method, body and signal would get back. */
type StubbedTransport = (
  ...request: [path: string, method: string, body?: unknown, signal?: AbortSignal]
) => Promise<unknown>;

/** Stands in for app/api: replies come from the transport and still pass the caller's schema. */
export function stubbedApi(transport: StubbedTransport) {
  return {
    apiGet: async <Schema extends z.ZodType>(schema: Schema, path: string, signal?: AbortSignal) =>
      schema.parse(await transport(path, 'GET', undefined, signal)),
    apiSend: async <Schema extends z.ZodType>(schema: Schema, path: string, write: ApiWrite) =>
      schema.parse(await transport(path, write.method, write.body, write.signal)),
  };
}
