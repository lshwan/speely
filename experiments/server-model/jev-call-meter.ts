import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import { createServerLogger } from '../../server/telemetry/server-logger';

const jevCallRecordSchema = z.object({
  event: z.literal('jev.call'),
  outcome: z.enum(['answered', 'http_error', 'invalid_response', 'network_error']),
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
});

export type JevCallTotals = {
  requests: number;
  failedRequests: number;
  inputTokens: number;
  outputTokens: number;
};

/** A logger for JevClient that counts its calls as JevClient judged them: a rejected 200 reply is a failure too. */
export function createJevCallMeter(): { logger: FastifyBaseLogger; totals: () => JevCallTotals } {
  const totals: JevCallTotals = { requests: 0, failedRequests: 0, inputTokens: 0, outputTokens: 0 };

  const destination = {
    write(line: string) {
      const record = jevCallRecordSchema.safeParse(JSON.parse(line));
      if (!record.success) return;
      totals.requests++;
      if (record.data.outcome !== 'answered') totals.failedRequests++;
      totals.inputTokens += record.data.inputTokens ?? 0;
      totals.outputTokens += record.data.outputTokens ?? 0;
    },
  };

  return {
    logger: createServerLogger({ level: 'info', format: 'json' }, destination),
    totals: () => ({ ...totals }),
  };
}
