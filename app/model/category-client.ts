import { abortScope } from '../abort-scope';
import { apiSend } from '../api';
import { acknowledgementSchema } from '../../domain/contracts';
import { categoryResponseSchema, type CategoryFeedback } from '../../domain/jev-category';
import type { CaptureExtraction } from '../../domain/extraction/capture-reader';
import { redactIdentifiers } from '../../domain/extraction/extraction';

const active = new Set<AbortController>();

export function cancelCategoryRequests() {
  for (const controller of active) controller.abort();
}

export const tableCategoryDiagnostics = { completed: false, uniqueMerchants: 0, chunks: 0 };

// Merchants are sent before the user reviews the row; strip identifiers the model may have copied from raw text.
function merchantForJev(merchant: string): string {
  return redactIdentifiers(merchant.trim());
}

type Category = CaptureExtraction[number]['category'];

type CategoryOrigin = { batchId: string; position: number; suggested: Category };

type KeptCategory = { merchant: string | null; category: Category };

/** What the current rows were suggested, kept in memory only, to report the categories the user kept. */
export type CategorySuggestions = {
  /** Replaces what is remembered with one finished suggestion run. */
  adopt(origins: ReadonlyMap<string, CategoryOrigin>): void;
  forget(): void;
  sendFeedback(transactions: readonly KeptCategory[]): Promise<void>;
};

/** One choice per suggested merchant: kept if every row kept it, else the first category that differs. */
function feedbackFor(
  origins: ReadonlyMap<string, CategoryOrigin>,
  transactions: readonly KeptCategory[],
): CategoryFeedback[] {
  const choices = new Map<CategoryOrigin, CategoryFeedback['choices'][number]>();
  for (const transaction of transactions) {
    const origin = transaction.merchant
      ? origins.get(merchantForJev(transaction.merchant))
      : undefined;
    if (!origin) continue;
    const previous = choices.get(origin);
    if (previous && previous.final !== previous.suggested) continue;
    choices.set(origin, {
      position: origin.position,
      suggested: origin.suggested,
      final: transaction.category,
    });
  }
  const byBatch = new Map<string, CategoryFeedback['choices']>();
  for (const [origin, choice] of choices)
    byBatch.set(origin.batchId, [...(byBatch.get(origin.batchId) ?? []), choice]);
  return [...byBatch].map(([batchId, batchChoices]) => ({ batchId, choices: batchChoices }));
}

export function createCategorySuggestions(): CategorySuggestions {
  const origins = new Map<string, CategoryOrigin>();

  return {
    adopt(finished) {
      origins.clear();
      for (const [merchant, origin] of finished) origins.set(merchant, origin);
    },
    forget: () => origins.clear(),
    async sendFeedback(transactions) {
      const feedback = feedbackFor(origins, transactions);
      origins.clear();
      for (const batch of feedback) {
        try {
          await apiSend(acknowledgementSchema, '/categories/feedback', {
            method: 'POST',
            body: batch,
          });
        } catch {
          // Feedback only improves categorization; a lost report never blocks the saved import.
        }
      }
    },
  };
}

export async function suggestMerchantCategories(
  merchants: string[],
  options: {
    onProgress?: (message: string) => void;
    signal?: AbortSignal;
    suggestions?: CategorySuggestions;
  } = {},
) {
  const { onProgress, suggestions } = options;
  if (
    !merchants.length ||
    merchants.length > 100 ||
    merchants.some(m => !m.trim() || m.length > 120)
  )
    throw new Error('분류할 가맹점을 확인해 주세요.');

  const controller = new AbortController();
  active.add(controller);
  const scope = abortScope([options.signal, controller.signal]);
  const signal = scope.signal;

  try {
    Object.assign(tableCategoryDiagnostics, { completed: false, uniqueMerchants: 0, chunks: 0 });

    const unique = [...new Set(merchants.map(merchantForJev))],
      results = new Map<
        string,
        { category: CaptureExtraction[number]['category']; confidence: number }
      >(),
      runOrigins = new Map<string, CategoryOrigin>();

    for (let start = 0; start < unique.length; start += 10) {
      signal?.throwIfAborted();
      onProgress?.(`Jev 분류 제안 중 · ${start}/${unique.length}`);

      const batch = unique.slice(start, start + 10);
      const batchId = crypto.randomUUID();
      const response = await apiSend(categoryResponseSchema, '/categories/suggest', {
        method: 'POST',
        body: { merchants: batch, batchId },
        signal,
      });
      signal?.throwIfAborted();
      if (response.categories.length !== batch.length)
        throw new Error('분류 결과 개수가 맞지 않아요. 다시 시도하세요.');
      response.categories.forEach((value, i) => {
        results.set(batch[i], value);
        runOrigins.set(batch[i], { batchId, position: i, suggested: value.category });
      });

      tableCategoryDiagnostics.uniqueMerchants += batch.length;
      tableCategoryDiagnostics.chunks++;
    }

    tableCategoryDiagnostics.completed = true;
    // Only a run that returned every category was shown to the user.
    suggestions?.adopt(runOrigins);
    return merchants.map(m => ({ category: results.get(merchantForJev(m))!.category }));
  } catch (error) {
    if (signal.aborted) throw new Error('분류 제안을 중지했어요. 선택한 내역은 유지됩니다.');
    throw error;
  } finally {
    scope.dispose();
    active.delete(controller);
  }
}

type SuggestedCategory = CaptureExtraction[number]['category'];

/** Rows with the category Jev suggests for their merchant, matched by merchant name; a row without one stays 기타. */
export async function classifyExtractedRows<Row extends { merchant: string | null }>(
  rows: readonly Row[],
  options: Parameters<typeof suggestMerchantCategories>[1] = {},
): Promise<(Omit<Row, 'category'> & { category: SuggestedCategory })[]> {
  const merchants = [...new Set(rows.flatMap(row => (row.merchant?.trim() ? [row.merchant] : [])))];
  const suggestions = merchants.length ? await suggestMerchantCategories(merchants, options) : [];
  const categoryByMerchant = new Map(
    merchants.map((merchant, index) => [merchant, suggestions[index].category]),
  );

  return rows.map(row => ({
    ...row,
    category: categoryByMerchant.get(row.merchant ?? '') ?? '기타',
  }));
}
