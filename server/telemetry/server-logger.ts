import { pino, stdTimeFunctions, symbols, type DestinationStream, type LoggerOptions } from 'pino';
import { trace, TraceFlags } from '@opentelemetry/api';
import type { FastifyBaseLogger } from 'fastify';
import { hostname } from 'node:os';
import { ZodError } from 'zod';
import { ApiError } from '../api-errors';
import { redactIdentifiers } from '../../domain/extraction/extraction';
import {
  errorNamePattern,
  logRecordSchema,
  type BusinessEvent,
  type ErrorRecord,
  type RequestRecord,
} from './log-records';
import { activeOperationScope } from './operation-scope';

type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export type LogSettings = {
  level: LogLevel;
  format: 'json' | 'pretty';
  /** Turns the trace id into Cloud Logging's `projects/<project>/traces/<id>` form. */
  gcpProject?: string;
  /** The deployed git revision, stamped on every line. */
  release?: string;
};

export const serverServiceName = 'speely-server';

/** Fastify logs its listening address as free text; this fixed text is dropped, and `server.listening` carries the port. */
const droppedListeningText = 'fastify.listening';

export function listeningTextResolver(): string {
  return droppedListeningText;
}

const severityByLevel: Readonly<Record<string, string>> = Object.freeze({
  trace: 'DEBUG',
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARNING',
  error: 'ERROR',
  fatal: 'CRITICAL',
});

const reportedErrorEventType =
  'type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent';

function traceFields(gcpProject: string | undefined): Record<string, string | boolean> {
  const spanContext = trace.getActiveSpan()?.spanContext();
  if (!spanContext) return {};
  return {
    'logging.googleapis.com/trace': gcpProject
      ? `projects/${gcpProject}/traces/${spanContext.traceId}`
      : spanContext.traceId,
    'logging.googleapis.com/spanId': spanContext.spanId,
    'logging.googleapis.com/trace_sampled':
      (spanContext.traceFlags & TraceFlags.SAMPLED) === TraceFlags.SAMPLED,
  };
}

function shapeOf(argument: unknown): string {
  if (argument instanceof Error) return 'error';
  return typeof argument;
}

/** The one place a log line is shaped: anything that is not an allow-listed record is replaced, so free text never reaches the output. */
function writtenLine(arguments_: readonly unknown[]): { fields: object; message: string } {
  const parsed = logRecordSchema.safeParse(arguments_[0]);
  if (!parsed.success)
    return {
      fields: { event: 'log.rejected', rejectedShape: shapeOf(arguments_[0]) },
      message: 'log.rejected',
    };

  const record = parsed.data;
  if (record.event === 'http.request')
    return { fields: record, message: `${record.method} ${record.route} ${record.status}` };
  if (record.event === 'server.error') {
    const { stack, ...fields } = record;
    return {
      fields: {
        ...fields,
        '@type': reportedErrorEventType,
        serviceContext: { service: serverServiceName },
      },
      message: redactIdentifiers(stack),
    };
  }
  return { fields: record, message: record.event };
}

/** One human-readable line per record for local runs; the JSON form is what Cloud Logging parses. */
function prettyDestination(output: NodeJS.WritableStream): DestinationStream {
  return {
    write(line: string) {
      const { time, severity, message, ...fields } = JSON.parse(line);
      const details = Object.entries(fields)
        .filter(([key]) => !key.startsWith('logging.googleapis.com/'))
        .map(([key, field]) => `${key}=${JSON.stringify(field)}`)
        .join(' ');
      output.write(`${time} ${severity} ${message} ${details}\n`);
    },
  };
}

export function createServerLogger(
  settings: LogSettings,
  destination: DestinationStream = settings.format === 'pretty'
    ? prettyDestination(process.stdout)
    : pino.destination(1),
): FastifyBaseLogger {
  const runtime = {
    release: settings.release ?? 'unknown',
    instance: hostname(),
    node: process.version,
  };
  const options: LoggerOptions = {
    level: settings.level,
    base: undefined,
    messageKey: 'message',
    timestamp: stdTimeFunctions.isoTime,
    formatters: {
      level: label => ({ severity: severityByLevel[label] ?? 'DEFAULT' }),
      bindings: () => ({}),
    },
    // Child bindings (Fastify's `reqId`, or anything a caller binds) skip the formatter above.
    onChild: child => Reflect.set(child, symbols.chindingsSym, ''),
    hooks: {
      logMethod(arguments_, method) {
        if (arguments_[0] === droppedListeningText) return;
        const { fields, message } = writtenLine(arguments_);
        const operation = activeOperationScope();
        method.call(
          this,
          {
            ...fields,
            ...(operation ? { operation } : {}),
            runtime: { ...runtime, uptimeSeconds: Math.round(process.uptime()) },
            ...traceFields(settings.gcpProject),
          },
          message,
        );
      },
    },
  };
  return pino(options, destination);
}

export function silentLogger(): FastifyBaseLogger {
  return createServerLogger({ level: 'silent', format: 'json' });
}

/** Failures the server recovers from: worth a look, not an alert. */
function isRecoveredFailure(event: BusinessEvent): boolean {
  if (event.event === 'privacy_log.delivery_failed') return true;
  if (event.event === 'database.connection_lost') return true;
  if (event.event === 'jev.call') return event.outcome !== 'answered';
  if (event.event === 'mail.sent') return event.outcome !== 'accepted';
  if (event.event === 'account.recovery_requested') return event.outcome === 'mail_busy';
  return false;
}

export function logEvent(logger: FastifyBaseLogger, event: BusinessEvent): void {
  if (isRecoveredFailure(event)) logger.warn(event);
  else logger.info(event);
}

export function logRequest(logger: FastifyBaseLogger, record: RequestRecord): void {
  if (record.status >= 500) logger.error(record);
  else logger.info(record);
}

/** Field names and indexes stay; anything else (a record key taken from input) becomes `*`. */
function issuePathOf(path: readonly PropertyKey[]): string[] {
  return path.slice(0, 10).map(segment => {
    const text = String(segment);
    return /^[A-Za-z_]\w{0,40}$|^\d{1,5}$/.test(text) ? text : '*';
  });
}

/** Expected refusals: zod issue paths and codes, or an ApiError's status and fixed message. */
export function logRefusal(logger: FastifyBaseLogger, error: unknown): void {
  if (error instanceof ZodError) {
    logger.info({
      event: 'request.invalid',
      issues: error.issues
        .slice(0, 20)
        .map(issue => ({ path: issuePathOf(issue.path), code: issue.code })),
      issueCount: error.issues.length,
    });
    return;
  }
  if (!(error instanceof ApiError)) return;
  const record = {
    event: 'request.refused',
    status: error.statusCode,
    errorName: errorName(error),
    userMessage: redactIdentifiers(error.message).slice(0, 200),
  } as const;
  if (error.statusCode >= 500) logger.warn(record);
  else logger.info(record);
}

function errorName(error: unknown): string {
  if (!(error instanceof Error)) return 'NonError';
  // Subclasses that keep the inherited name (ApiError) are told apart by their class.
  const name = error.name === 'Error' ? error.constructor.name : error.name;
  return errorNamePattern.test(name) ? name : 'Error';
}

/** An idle pooled connection died; the pool replaces it, so it is a warning, not a failed request. */
export function logLostDatabaseConnection(logger: FastifyBaseLogger, error: unknown): void {
  const sqlState = error instanceof Error && 'code' in error ? String(error.code) : '';
  logEvent(logger, {
    event: 'database.connection_lost',
    errorName: errorName(error),
    ...(/^[0-9A-Z]{5}$/.test(sqlState) ? { sqlState } : {}),
  });
}

function errorCodeOf(error: unknown): { errorCode?: string } {
  const code = error instanceof Error && 'code' in error ? String(error.code) : '';
  return /^[A-Z][A-Z0-9_]{0,59}$/.test(code) ? { errorCode: code } : {};
}

const withheldMessage = '[message withheld]';

/**
 * The stack frames under a header Error Reporting can group. Messages are built from data
 * (merchants, amounts, names), so only an ApiError's fixed text is kept.
 */
function messageFreeStack(name: string, error: unknown): string {
  if (!(error instanceof Error)) return `${name}: ${withheldMessage}`;
  const header =
    error instanceof ApiError ? `${name}: ${error.message}` : `${name}: ${withheldMessage}`;
  const frames = (error.stack ?? '').split('\n').filter(line => /^\s+at /.test(line));
  return [header, ...frames].join('\n');
}

/** Logs at ERROR with the stack, in the shape Cloud Error Reporting groups. */
export function logError(logger: FastifyBaseLogger, error: unknown, route?: string): void {
  const name = errorName(error);
  const record: ErrorRecord = {
    event: 'server.error',
    errorName: name,
    ...errorCodeOf(error),
    stack: messageFreeStack(name, error).slice(0, 8000),
    ...(route ? { route } : {}),
  };
  logger.error(record);
}
