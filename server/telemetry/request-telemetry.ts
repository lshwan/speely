import { randomBytes } from 'node:crypto';
import {
  context,
  defaultTextMapGetter,
  isSpanContextValid,
  ROOT_CONTEXT,
  SpanStatusCode,
  trace,
  TraceFlags,
  type Context,
  type Span,
  type SpanContext,
} from '@opentelemetry/api';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requestRecordSchema, type RequestRecord } from './log-records';
import { logRequest } from './server-logger';
import { categorizationRoutes } from './categorization-log';
import { sessionCookieName } from '../auth/sessions';
import {
  acceptLanguageOf,
  clientOf,
  httpVersionOf,
  mediaTypeOf,
  nonNegativeIntegerOf,
  rateLimitOf,
  userAgentFamilyOf,
} from './request-facts';
import { incomingTracePropagator, setSpanFields, startRequestSpan } from './tracing';
import { operationScopeSchema, withOperationScope, type OperationScope } from './operation-scope';

/** Carries the request's trace id back on every response and is exposed through CORS, so a client can quote it. */
export const traceIdHeader = 'x-trace-id';

/** nginx's convention for a client that left before the response finished. */
const clientClosedStatus = 499;

const healthRoute = '/api/health';

const ledgerParamsSchema = z.object({ groupId: z.uuid() });

type RequestTrace = { span: Span; context: Context };

/** Without a registered tracer (tests, scripts) the request still gets ids to log and return. */
function generatedSpanContext(parent: Context): SpanContext {
  const parentSpanContext = trace.getSpanContext(parent);
  return {
    traceId: parentSpanContext?.traceId ?? randomBytes(16).toString('hex'),
    spanId: randomBytes(8).toString('hex'),
    traceFlags: TraceFlags.NONE,
  };
}

function routeOf(request: FastifyRequest): string {
  return request.routeOptions.url ?? 'unmatched';
}

function methodOf(request: FastifyRequest): RequestRecord['method'] {
  const method = requestRecordSchema.shape.method.safeParse(request.method.toUpperCase());
  return method.success ? method.data : 'OTHER';
}

const opaqueIdSchema = z.record(z.string(), z.uuid());

/** A path is kept only when the client could not type into it: a fixed route whose parameters are all ids. */
function hasOnlyIdParameters(request: FastifyRequest): boolean {
  const route = request.routeOptions.url;
  return (
    Boolean(route) && !route?.includes('*') && opaqueIdSchema.safeParse(request.params).success
  );
}

function requestScopeOf(request: FastifyRequest): OperationScope {
  const scope: OperationScope = {
    type: 'request',
    method: methodOf(request),
    route: routeOf(request),
    path: request.url.split('?')[0],
  };
  const parsed = operationScopeSchema.safeParse(scope);
  if (parsed.success && hasOnlyIdParameters(request)) return parsed.data;
  return { type: 'request', method: methodOf(request), route: routeOf(request) };
}

function startRequestTrace(request: FastifyRequest): RequestTrace {
  const parent = incomingTracePropagator.extract(
    ROOT_CONTEXT,
    request.headers,
    defaultTextMapGetter,
  );
  const started = startRequestSpan(`${request.method} ${routeOf(request)}`, parent);
  const span = isSpanContextValid(started.spanContext())
    ? started
    : trace.wrapSpanContext(generatedSpanContext(parent));
  setSpanFields(span, { 'http.request.method': request.method, 'http.route': routeOf(request) });
  return {
    span,
    context: withOperationScope(trace.setSpan(parent, span), requestScopeOf(request)),
  };
}

function requestRecordOf(outcome: {
  request: FastifyRequest;
  reply: FastifyReply;
  status: number;
  aborted: boolean;
}): RequestRecord {
  const { request, reply, status, aborted } = outcome;
  const optional = <Key extends keyof RequestRecord>(key: Key, field: RequestRecord[Key]) =>
    field === undefined ? {} : { [key]: field };
  return {
    event: 'http.request',
    method: methodOf(request),
    route: routeOf(request),
    status,
    latencyMs: Math.round(reply.elapsedTime),
    ...optional('contentType', mediaTypeOf(reply.getHeader('content-type'))),
    ...optional('httpVersion', httpVersionOf(request.raw.httpVersion)),
    client: clientOf(request.headers),
    userAgentFamily: userAgentFamilyOf(request.headers),
    ...optional('acceptLanguage', acceptLanguageOf(request.headers)),
    hasSessionCookie: Boolean(request.cookies?.[sessionCookieName]),
    hasCsrfToken: Boolean(request.headers['x-csrf-token']),
    ...(aborted ? { aborted: true } : {}),
    ...(categorizationRoutes.has(routeOf(request)) ? {} : linkableFactsOf(request, reply)),
  };
}

/** Sizes, identity and the per-account rate-limit count: left off categorization requests, which feed the anonymous log. */
function linkableFactsOf(
  request: FastifyRequest,
  reply: FastifyReply,
): Pick<
  RequestRecord,
  'requestBytes' | 'responseBytes' | 'accountId' | 'sessionAgeSeconds' | 'ledgerId' | 'rateLimit'
> {
  const ledger = ledgerParamsSchema.safeParse(request.params);
  const requestBytes = nonNegativeIntegerOf(request.headers['content-length']);
  const responseBytes = nonNegativeIntegerOf(reply.getHeader('content-length'));
  const rateLimit = rateLimitOf(
    reply.getHeader('x-ratelimit-limit'),
    reply.getHeader('x-ratelimit-remaining'),
  );
  return {
    ...(rateLimit === undefined ? {} : { rateLimit }),
    ...(requestBytes === undefined ? {} : { requestBytes }),
    ...(responseBytes === undefined ? {} : { responseBytes }),
    ...(request.userId ? { accountId: request.userId } : {}),
    ...(request.sessionIssuedAtMs
      ? {
          sessionAgeSeconds: Math.max(
            0,
            Math.round((Date.now() - request.sessionIssuedAtMs) / 1000),
          ),
        }
      : {}),
    ...(ledger.success ? { ledgerId: ledger.data.groupId } : {}),
  };
}

/**
 * One server span and one `http.request` line per request, continuing the load balancer's trace.
 * Register before every other hook so authentication and handlers run inside the span.
 */
export function registerRequestTelemetry(app: FastifyInstance): void {
  const traces = new WeakMap<FastifyRequest, RequestTrace>();

  const finish = (request: FastifyRequest, reply: FastifyReply, aborted: boolean) => {
    const requestTrace = traces.get(request);
    if (!requestTrace) return;
    traces.delete(request);

    const status = aborted ? clientClosedStatus : reply.statusCode;
    const record = requestRecordOf({ request, reply, status, aborted });

    setSpanFields(requestTrace.span, {
      'http.response.status_code': status,
      ...(record.accountId ? { 'speely.account_id': record.accountId } : {}),
      ...(record.ledgerId ? { 'speely.ledger_id': record.ledgerId } : {}),
    });
    if (status >= 500) requestTrace.span.setStatus({ code: SpanStatusCode.ERROR });
    requestTrace.span.end();

    if (record.route === healthRoute && status < 500) return;
    context.with(requestTrace.context, () => logRequest(request.log, record));
  };

  app.addHook('onRequest', (request, reply, done) => {
    const requestTrace = startRequestTrace(request);
    traces.set(request, requestTrace);
    reply.header(traceIdHeader, requestTrace.span.spanContext().traceId);

    // A client that disconnects mid-response never reaches onResponse.
    reply.raw.once('close', () => {
      if (!reply.raw.writableFinished) finish(request, reply, true);
    });

    // Body parsing and stream events would otherwise run outside the request's context.
    context.bind(requestTrace.context, request.raw);
    context.bind(requestTrace.context, reply.raw);
    context.with(requestTrace.context, done);
  });

  app.addHook('onResponse', async (request, reply) => finish(request, reply, false));
}
