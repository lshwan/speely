import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { categorySchema } from '../../domain/contracts';
import { seoulDate } from '../../domain/ledger';
import { categoryBatchSize, type CategoryFeedback } from '../../domain/jev-category';
import { categoryCriteria, categoryExamplesVersion } from '../../domain/jev-category-examples';
import { isPersonIdentifying } from '../../domain/merchant-anonymity';

/** Cloud Logging routes lines carrying this stream to their own bucket, away from the request logs. */
export const categorizationLogStream = 'jev-categorization';

/** Their request and response sizes would re-link anonymous entries to the account in the request log. */
export const categorizationRoutes: ReadonlySet<string> = new Set([
  '/api/categories/suggest',
  '/api/categories/feedback',
]);

const categorizationFlushIntervalMs = 24 * 3600_000;

/** Flushing early keeps memory bounded; a full buffer still mixes many people's entries. */
const categorizationBufferLimit = 5000;

const alternativeCount = 3;

const knownBusinesses: ReadonlySet<string> = new Set(
  Object.values(categoryCriteria).flatMap(criterion => criterion.examples),
);

const probability = z.number().min(0).max(1);

const position = z
  .number()
  .int()
  .min(0)
  .max(categoryBatchSize - 1);

const day = z.iso.date();

/**
 * The anonymous categorization record: no account, ledger, trace, address, client or time finer
 * than the Seoul day. A suggestion and its final category share only a client-minted batch id.
 */
const categorizationEntrySchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('suggestion'),
      batchId: z.uuid(),
      position,
      merchant: z.string().min(1).max(120),
      suggestedCategory: categorySchema,
      confidence: probability,
      alternatives: z
        .array(z.object({ category: categorySchema, probability }).strict())
        .max(alternativeCount),
      categoryListVersion: z.literal(categoryExamplesVersion),
      model: z.string().regex(/^[\w.-]{1,60}$/),
      day,
    })
    .strict(),
  z
    .object({
      kind: z.literal('outcome'),
      batchId: z.uuid(),
      position,
      suggestedCategory: categorySchema,
      finalCategory: categorySchema,
      outcome: z.enum(['accepted', 'changed']),
      day,
    })
    .strict(),
  z.object({ kind: z.literal('dropped'), droppedCount: z.number().int().min(1), day }).strict(),
]);

type CategorizationEntry = z.infer<typeof categorizationEntrySchema>;

export type CategorySuggestionRecord = {
  position: number;
  merchant: string;
  category: z.infer<typeof categorySchema>;
  confidence: number;
  probabilities: Readonly<Record<string, number>>;
};

export type CategorizationLog = {
  recordSuggestions(batch: {
    batchId: string;
    model: string;
    suggestions: readonly CategorySuggestionRecord[];
  }): void;
  recordOutcomes(feedback: CategoryFeedback): void;
  flush(): void;
  stop(): void;
};

function alternativesOf(
  suggestion: CategorySuggestionRecord,
): Extract<CategorizationEntry, { kind: 'suggestion' }>['alternatives'] {
  return Object.entries(suggestion.probabilities)
    .filter(([category]) => category !== suggestion.category)
    .sort(([, left], [, right]) => right - left)
    .slice(0, alternativeCount)
    .flatMap(([category, share]) => {
      const parsed = categorySchema.safeParse(category);
      return parsed.success ? [{ category: parsed.data, probability: share }] : [];
    });
}

function shuffled<Entry>(entries: readonly Entry[]): Entry[] {
  const order = [...entries];
  for (let i = order.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/**
 * Buffers entries and writes them shuffled once a day, so neither their order nor their write
 * time lines up with the request that produced them.
 */
export function createCategorizationLog(options: {
  write: (line: string) => void;
  now?: () => Date;
  flushIntervalMs?: number;
}): CategorizationLog {
  const now = options.now ?? (() => new Date());
  const buffer: CategorizationEntry[] = [];
  const droppedByDay = new Map<string, number>();

  const countDropped = (droppedDay: string) =>
    droppedByDay.set(droppedDay, (droppedByDay.get(droppedDay) ?? 0) + 1);

  const flush = () => {
    const dropped = [...droppedByDay].map(([droppedDay, droppedCount]) => ({
      kind: 'dropped' as const,
      droppedCount,
      day: droppedDay,
    }));
    droppedByDay.clear();
    for (const entry of shuffled([...buffer.splice(0), ...dropped]))
      options.write(
        `${JSON.stringify({ severity: 'INFO', logStream: categorizationLogStream, message: categorizationLogStream, ...entry })}\n`,
      );
  };

  /** Anything the schema refuses is counted as dropped, never written. */
  const add = (entry: CategorizationEntry) => {
    const parsed = categorizationEntrySchema.safeParse(entry);
    if (!parsed.success) {
      countDropped(entry.day);
      return;
    }
    buffer.push(parsed.data);
    if (buffer.length >= categorizationBufferLimit) flush();
  };

  const timer = setInterval(flush, options.flushIntervalMs ?? categorizationFlushIntervalMs);
  timer.unref();

  return {
    recordSuggestions({ batchId, model, suggestions }) {
      const today = seoulDate(now());
      for (const suggestion of suggestions) {
        if (isPersonIdentifying(suggestion.merchant, knownBusinesses)) {
          countDropped(today);
          continue;
        }
        add({
          kind: 'suggestion',
          batchId,
          position: suggestion.position,
          merchant: suggestion.merchant,
          suggestedCategory: suggestion.category,
          confidence: suggestion.confidence,
          alternatives: alternativesOf(suggestion),
          categoryListVersion: categoryExamplesVersion,
          model,
          day: today,
        });
      }
    },
    recordOutcomes({ batchId, choices }) {
      const today = seoulDate(now());
      for (const choice of choices)
        add({
          kind: 'outcome',
          batchId,
          position: choice.position,
          suggestedCategory: choice.suggested,
          finalCategory: choice.final,
          outcome: choice.suggested === choice.final ? 'accepted' : 'changed',
          day: today,
        });
    },
    flush,
    stop() {
      clearInterval(timer);
      flush();
    },
  };
}

/** For tests and local runs: categorization is never recorded. */
export function discardedCategorizationLog(): CategorizationLog {
  return {
    recordSuggestions: () => {},
    recordOutcomes: () => {},
    flush: () => {},
    stop: () => {},
  };
}
