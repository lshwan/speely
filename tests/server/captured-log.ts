import type { FastifyBaseLogger } from 'fastify';
import { createServerLogger } from '../../server/telemetry/server-logger';

export type CapturedLog = {
  logger: FastifyBaseLogger;
  lines: Record<string, unknown>[];
  raw: string[];
};

/** A JSON server logger whose lines are kept in memory for assertions. */
export function capturedLog(level: 'info' | 'debug' = 'debug'): CapturedLog {
  const lines: Record<string, unknown>[] = [];
  const raw: string[] = [];
  const logger = createServerLogger(
    { level, format: 'json', gcpProject: 'speely-test' },
    {
      write: line => {
        raw.push(line);
        lines.push(JSON.parse(line));
      },
    },
  );
  return { logger, lines, raw };
}
