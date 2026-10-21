import { z } from 'zod';
import type { Violation } from './violation-baseline';

const oxlintReportSchema = z.object({
  diagnostics: z.array(
    z.object({
      code: z.string(),
      message: z.string(),
      filename: z.string(),
      labels: z.array(z.object({ span: z.object({ line: z.number() }) })),
    }),
  ),
});

export function violationsFromOxlintReport(json: string): Violation[] {
  return oxlintReportSchema.parse(JSON.parse(json)).diagnostics.map(diagnostic => ({
    file: diagnostic.filename,
    rule: diagnostic.code,
    line: diagnostic.labels[0]?.span.line ?? 0,
    message: diagnostic.message,
  }));
}
