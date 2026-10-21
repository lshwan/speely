import { z } from 'zod';
import type { LogSettings } from './server-logger';
import type { TracingSettings } from './tracing';

export type TelemetrySettings = {
  log: LogSettings;
  tracing: TracingSettings;
  /** Whether the anonymous Jev categorization log is written (its own Cloud Logging bucket). */
  categorizationLog: boolean;
};

const environmentSchema = z.object({
  SPEELY_LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .optional(),
  SPEELY_LOG_FORMAT: z.enum(['json', 'pretty']).default('json'),
  SPEELY_GCP_PROJECT: z
    .string()
    .regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/)
    .optional(),
  SPEELY_OTLP_TRACES_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  SPEELY_TRACE_SAMPLE_RATIO: z.coerce.number().min(0).max(1).default(1),
  SPEELY_CATEGORIZATION_LOG: z.enum(['on', 'off']).optional(),
  SPEELY_RELEASE: z
    .string()
    .regex(/^[\w.-]{1,40}$/)
    .optional(),
});

/** Production logs at info by default; tests and local runs stay quiet unless the environment asks. */
export function telemetrySettings(
  environment: Record<string, string | undefined>,
  production: boolean,
): TelemetrySettings {
  const parsed = environmentSchema.safeParse(
    Object.fromEntries(Object.entries(environment).filter(([, setting]) => setting !== '')),
  );
  if (!parsed.success)
    throw new Error(
      `Invalid telemetry settings: ${parsed.error.issues.map(issue => issue.path.join('.')).join(', ')}`,
    );
  const settings = parsed.data;
  return {
    log: {
      level: settings.SPEELY_LOG_LEVEL ?? (production ? 'info' : 'silent'),
      format: settings.SPEELY_LOG_FORMAT,
      gcpProject: settings.SPEELY_GCP_PROJECT,
      release: settings.SPEELY_RELEASE,
    },
    tracing: {
      otlpTracesEndpoint: settings.SPEELY_OTLP_TRACES_ENDPOINT,
      sampleRatio: settings.SPEELY_TRACE_SAMPLE_RATIO,
    },
    categorizationLog: (settings.SPEELY_CATEGORIZATION_LOG ?? (production ? 'on' : 'off')) === 'on',
  };
}
