import {
  context,
  SpanKind,
  SpanStatusCode,
  trace,
  TraceFlags,
  type Attributes,
  type Context,
  type Span,
  type TextMapPropagator,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { CompositePropagator, W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BasicTracerProvider,
  BatchSpanProcessor,
  SamplingDecision,
  TraceIdRatioBasedSampler,
  type ReadableSpan,
  type Sampler,
  type SpanExporter,
} from '@opentelemetry/sdk-trace-base';
import { serverServiceName } from './server-logger';

export type TracingSettings = {
  /** OTLP/HTTP traces endpoint of the local collector; without one, spans get ids but are not exported. */
  otlpTracesEndpoint?: string;
  sampleRatio: number;
};

export type Tracing = { flush: () => Promise<void>; shutdown: () => Promise<void> };

/** Internal steps worth a span; request spans are named `<METHOD> <route template>`. */
export type StepSpanName =
  | 'auth.session_check'
  | 'sqlite.transaction'
  | 'jev.request'
  | 'mail.send'
  | 'model.download_stream'
  | 'privacy_log.delivery'
  | 'backup.rotate';

/** Span attributes that leave the server; everything else is stripped before export. */
export type SpanFields = {
  'http.request.method'?: string;
  'http.route'?: string;
  'http.response.status_code'?: number;
  'server.address'?: string;
  'speely.account_id'?: string;
  'speely.ledger_id'?: string;
  'speely.jev.feature'?: string;
  'speely.jev.input_tokens'?: number;
  'speely.jev.output_tokens'?: number;
  'speely.outcome'?: string;
  'speely.size_bytes'?: number;
};

const exportedAttributeKeys: ReadonlySet<string> = new Set<keyof Required<SpanFields>>([
  'http.request.method',
  'http.route',
  'http.response.status_code',
  'server.address',
  'speely.account_id',
  'speely.ledger_id',
  'speely.jev.feature',
  'speely.jev.input_tokens',
  'speely.jev.output_tokens',
  'speely.outcome',
  'speely.size_bytes',
]);

/** The load balancer's health probes would dominate the span budget and say nothing. */
const unsampledRequestSpans: ReadonlySet<string> = new Set(['GET /api/health', 'HEAD /api/health']);

const tracerName = serverServiceName;

const cloudTraceContextHeader = 'x-cloud-trace-context';

const cloudTraceContextFormat = /^([0-9a-f]{32})\/(\d{1,20})(?:;o=([01]))?$/i;

const largestSpanId = 2n ** 64n - 1n;

/** Reads Google's `X-Cloud-Trace-Context: TRACE/SPAN_DECIMAL;o=1`; the W3C `traceparent` wins when both arrive. */
const cloudTraceContextPropagator: TextMapPropagator = {
  inject() {},
  extract(parentContext, carrier, getter) {
    const header = getter.get(carrier, cloudTraceContextHeader);
    const match = (Array.isArray(header) ? header[0] : header)?.match(cloudTraceContextFormat);
    if (!match) return parentContext;
    const spanNumber = BigInt(match[2]);
    const traceId = match[1].toLowerCase();
    if (spanNumber === 0n || spanNumber > largestSpanId || /^0+$/.test(traceId))
      return parentContext;
    return trace.setSpanContext(parentContext, {
      traceId,
      spanId: spanNumber.toString(16).padStart(16, '0'),
      traceFlags: match[3] === '1' ? TraceFlags.SAMPLED : TraceFlags.NONE,
      isRemote: true,
    });
  },
  fields: () => [cloudTraceContextHeader],
};

const w3cPropagator = new W3CTraceContextPropagator();

export const incomingTracePropagator: TextMapPropagator = new CompositePropagator({
  propagators: [cloudTraceContextPropagator, w3cPropagator],
});

/** Requests and background jobs sample by ratio whatever the caller sent; children follow their local parent. */
function speelySampler(sampleRatio: number): Sampler {
  const ratioSampler = new TraceIdRatioBasedSampler(sampleRatio);
  return {
    shouldSample(parentContext, traceId, spanName) {
      const parent = trace.getSpanContext(parentContext);
      if (parent && !parent.isRemote)
        return {
          decision:
            (parent.traceFlags & TraceFlags.SAMPLED) === TraceFlags.SAMPLED
              ? SamplingDecision.RECORD_AND_SAMPLED
              : SamplingDecision.NOT_RECORD,
        };
      if (unsampledRequestSpans.has(spanName)) return { decision: SamplingDecision.NOT_RECORD };
      return ratioSampler.shouldSample(parentContext, traceId);
    },
    toString: () => `SpeelySampler(${sampleRatio})`,
  };
}

function allowListedAttributes(attributes: Attributes): Attributes {
  return Object.fromEntries(
    Object.entries(attributes).filter(([key]) => exportedAttributeKeys.has(key)),
  );
}

/** Strips every attribute, event and link that is not allow-listed, whoever set it. */
export function allowListedSpanExporter(inner: SpanExporter): SpanExporter {
  const allowListed = (span: ReadableSpan): ReadableSpan =>
    Object.create(span, {
      attributes: { value: allowListedAttributes(span.attributes) },
      events: { value: [] },
      links: { value: [] },
      status: { value: { code: span.status.code } },
    });

  return {
    export: (spans, resultCallback) => inner.export(spans.map(allowListed), resultCallback),
    shutdown: () => inner.shutdown(),
    forceFlush: () => inner.forceFlush?.() ?? Promise.resolve(),
  };
}

/** Registers the process-wide tracer and async context; call once, from an entry point. */
export function startTracing(
  settings: TracingSettings,
  spanExporter: SpanExporter | undefined = settings.otlpTracesEndpoint
    ? new OTLPTraceExporter({ url: settings.otlpTracesEndpoint })
    : undefined,
): Tracing {
  const provider = new BasicTracerProvider({
    resource: resourceFromAttributes({ 'service.name': serverServiceName }),
    sampler: speelySampler(settings.sampleRatio),
    spanProcessors: spanExporter
      ? [new BatchSpanProcessor(allowListedSpanExporter(spanExporter))]
      : [],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(provider);
  return { flush: () => provider.forceFlush(), shutdown: () => provider.shutdown() };
}

export function setSpanFields(span: Span, fields: SpanFields): void {
  span.setAttributes(fields);
}

export function startRequestSpan(name: string, parentContext: Context): Span {
  return trace.getTracer(tracerName).startSpan(name, { kind: SpanKind.SERVER }, parentContext);
}

function failed(span: Span): void {
  span.setStatus({ code: SpanStatusCode.ERROR });
}

export function traceStep<Result>(name: StepSpanName, step: (span: Span) => Result): Result {
  return trace.getTracer(tracerName).startActiveSpan(name, span => {
    try {
      return step(span);
    } catch (error) {
      failed(span);
      throw error;
    } finally {
      span.end();
    }
  });
}

async function runTraced<Result>(
  span: Span,
  step: (span: Span) => Promise<Result>,
): Promise<Result> {
  try {
    return await step(span);
  } catch (error) {
    failed(span);
    throw error;
  } finally {
    span.end();
  }
}

export function traceAsyncStep<Result>(
  name: StepSpanName,
  step: (span: Span) => Promise<Result>,
  kind: SpanKind = SpanKind.INTERNAL,
): Promise<Result> {
  return trace.getTracer(tracerName).startActiveSpan(name, { kind }, span => runTraced(span, step));
}

function headersWith(
  headers: HeadersInit | undefined,
  added: Readonly<Record<string, string>>,
): HeadersInit {
  if (headers instanceof Headers) {
    const copy = new Headers(headers);
    for (const [name, value] of Object.entries(added)) copy.set(name, value);
    return copy;
  }
  if (Array.isArray(headers)) return [...headers, ...Object.entries(added)];
  return { ...headers, ...added };
}

/** A fetch that runs as a client span and carries `traceparent` to the upstream service. */
export function tracedFetch(spanName: StepSpanName, request: typeof fetch): typeof fetch {
  return (input, init) =>
    traceAsyncStep(
      spanName,
      async span => {
        const url = input instanceof Request ? input.url : String(input);
        setSpanFields(span, { 'server.address': new URL(url).host });
        const carrier: Record<string, string> = {};
        w3cPropagator.inject(context.active(), carrier, {
          set: (target, key, header) => {
            target[key] = header;
          },
        });
        const response = await request(input, {
          ...init,
          headers: headersWith(init?.headers, carrier),
        });
        setSpanFields(span, { 'http.response.status_code': response.status });
        if (!response.ok) failed(span);
        return response;
      },
      SpanKind.CLIENT,
    );
}
