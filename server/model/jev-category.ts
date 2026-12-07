import { categorySchema } from '../../domain/contracts';
import { jevModel } from '../../domain/jev-model';
import { categoryFeedbackSchema, categoryRequestSchema } from '../../domain/jev-category';
import { categoryCriteria } from '../../domain/jev-category-examples';
import { tableCategoryPrompt } from '../../domain/extraction/table-category';
import { redactIdentifiers } from '../../domain/extraction/extraction';
import { ApiError } from '../api-errors';
import { jevRequestTimeoutMs, type JevClient } from './jev-client';
import {
  discardedCategorizationLog,
  type CategorizationLog,
  type CategorySuggestionRecord,
} from '../telemetry/categorization-log';

/** Checks the route supplies: the account's categorization agreement and its live session. */
type CategoryAccess = {
  hasAgreed: () => Promise<boolean>;
  stillAuthorized: () => Promise<boolean>;
};

export class JevCategories {
  constructor(
    private readonly jev: JevClient,
    private readonly categorizationLog: CategorizationLog = discardedCategorizationLog(),
  ) {}

  /** Records the categories the user kept, against the anonymous suggestions they answer. */
  recordFeedback(input: unknown): void {
    this.categorizationLog.recordOutcomes(categoryFeedbackSchema.parse(input));
  }

  async classify(userId: string, input: unknown, access: CategoryAccess) {
    const { merchants, batchId } = categoryRequestSchema.parse(input);
    if (!(await access.hasAgreed()))
      throw new ApiError(403, '분류 제안에 동의한 뒤 사용할 수 있어요.');
    if (!this.jev.configured())
      throw new ApiError(
        503,
        'Jev 분류 서버를 준비 중이에요. 직접 분류하거나 나중에 다시 시도하세요.',
      );

    // Dedupe by what is actually sent: two names that redact alike are one upstream request.
    const redacted = merchants.map(merchant => redactIdentifiers(merchant)),
      unique = [...new Set(redacted)],
      results = new Map<string, Omit<CategorySuggestionRecord, 'position' | 'merchant'>>(),
      signal = AbortSignal.timeout(jevRequestTimeoutMs),
      budget = await this.jev.reserve(userId, unique.length, 'category');

    try {
      for (const merchant of unique) {
        if (!(await access.stillAuthorized())) throw new ApiError(401, '로그인이 만료되었습니다.');

        const answers = await budget.ask(
          {
            state: { merchant },
            questions: {
              category: {
                type: 'choice',
                instructions: tableCategoryPrompt.replace(
                  'JSON 하나만 출력하세요. /no_think',
                  '제시된 선택지 중 카테고리 하나를 선택하세요.',
                ),
                criteria: categoryCriteria,
              },
            },
          },
          signal,
        );

        results.set(merchant, {
          category: categorySchema.parse(answers.choice('category')),
          confidence: answers.confidence('category'),
          probabilities: answers.probabilities('category'),
        });
      }

      if (!(await access.stillAuthorized())) throw new ApiError(401, '로그인이 만료되었습니다.');

      const suggestions = redacted.map((merchant, position) => {
        const suggestion = results.get(merchant);
        if (!suggestion)
          throw new ApiError(
            503,
            'Jev 분류를 완료하지 못했어요. 내역은 유지됩니다. 잠시 후 다시 시도하거나 직접 분류하세요.',
          );
        return { ...suggestion, position, merchant };
      });
      // Only a client that asks for the category agreement announcing this log sends batchId.
      if (batchId)
        this.categorizationLog.recordSuggestions({ batchId, model: jevModel, suggestions });
      return {
        model: jevModel,
        categories: suggestions.map(({ category, confidence }) => ({ category, confidence })),
      };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      // Never expose upstream response bodies, merchant values or credentials.
      throw new ApiError(
        503,
        'Jev 분류를 완료하지 못했어요. 내역은 유지됩니다. 잠시 후 다시 시도하거나 직접 분류하세요.',
      );
    } finally {
      await budget.finish();
    }
  }
}
