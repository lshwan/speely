import { abortScope } from '../abort-scope';
import { api } from '../api';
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

/** What one import session suggested, kept in memory only, to report the categories the user kept. */
export type CategorySuggestions = {
  remember(merchant: string, origin: CategoryOrigin): void;
  sendFeedback(
    transactions: readonly { merchant: string | null; category: Category }[],
  ): Promise<void>;
};

export function createCategorySuggestions(): CategorySuggestions {
  const origins = new Map<string, CategoryOrigin>();

  const feedbackFor = (
    transactions: readonly { merchant: string | null; category: Category }[],
  ): CategoryFeedback[] => {
    const byBatch = new Map<string, CategoryFeedback['choices']>();
    for (const transaction of transactions) {
      const origin = transaction.merchant
        ? origins.get(merchantForJev(transaction.merchant))
        : undefined;
      if (!origin) continue;
      byBatch.set(origin.batchId, [
        ...(byBatch.get(origin.batchId) ?? []),
        { position: origin.position, suggested: origin.suggested, final: transaction.category },
      ]);
    }
    return [...byBatch].map(([batchId, choices]) => ({ batchId, choices: choices.slice(0, 100) }));
  };

  return {
    remember: (merchant, origin) => origins.set(merchant, origin),
    async sendFeedback(transactions) {
      const feedback = feedbackFor(transactions);
      origins.clear();
      for (const batch of feedback) {
        try {
          await api('/categories/feedback', 'POST', batch);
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
      >();

    for (let start = 0; start < unique.length; start += 10) {
      signal?.throwIfAborted();
      onProgress?.(`Jev 분류 제안 중 · ${start}/${unique.length}`);

      const batch = unique.slice(start, start + 10);
      const batchId = crypto.randomUUID();
      const response = categoryResponseSchema.parse(
        await api('/categories/suggest', 'POST', { merchants: batch, batchId }, signal),
      );
      signal?.throwIfAborted();
      if (response.categories.length !== batch.length)
        throw new Error('분류 결과 개수가 맞지 않아요. 다시 시도하세요.');
      response.categories.forEach((value, i) => {
        results.set(batch[i], value);
        suggestions?.remember(batch[i], { batchId, position: i, suggested: value.category });
      });

      tableCategoryDiagnostics.uniqueMerchants += batch.length;
      tableCategoryDiagnostics.chunks++;
    }

    tableCategoryDiagnostics.completed = true;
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
  const suggestions = merchants.length
    ? await suggestMerchantCategories(merchants, options)
    : [];
  const categoryByMerchant = new Map(
    merchants.map((merchant, index) => [merchant, suggestions[index].category]),
  );

  return rows.map(row => ({
    ...row,
    category: categoryByMerchant.get(row.merchant ?? '') ?? '기타',
  }));
}
