import { context, createContextKey, ROOT_CONTEXT, type Context } from '@opentelemetry/api';
import { z } from 'zod';

/** What a log line was written for: the API call being served, or the background job running. */
export const operationScopeSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('request'),
      method: z.string().regex(/^[A-Z]{1,10}$/),
      route: z.string().max(200),
      /** The concrete path without its query string; route parameters are opaque ids. */
      path: z
        .string()
        .max(300)
        .regex(/^\/[\w/.:~%-]*$/)
        .optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('job'),
      job: z.enum(['privacy_log.delivery', 'backup.rotate', 'process.health']),
    })
    .strict(),
]);

export type OperationScope = z.infer<typeof operationScopeSchema>;

export type JobName = Extract<OperationScope, { type: 'job' }>['job'];

const operationScopeKey = createContextKey('speely.operation-scope');

export function withOperationScope(parent: Context, scope: OperationScope): Context {
  return parent.setValue(operationScopeKey, scope);
}

/** The scope of the code running now, if it was started by a request or a job. */
export function activeOperationScope(): OperationScope | undefined {
  const parsed = operationScopeSchema.safeParse(context.active().getValue(operationScopeKey));
  return parsed.success ? parsed.data : undefined;
}

/** Runs background work as the named job, outside whatever request scheduled it. */
export function runAsJob<Result>(job: JobName, work: () => Result): Result {
  return context.with(withOperationScope(ROOT_CONTEXT, { type: 'job', job }), work);
}
