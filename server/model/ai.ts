import { z } from 'zod';
import { categorySchema, dateSchema, querySchema, type LedgerQuery } from '../../domain/contracts';
import { bounds, seoulDate, selectTransactions, summarize } from '../../domain/ledger';
import { newWidget } from '../../domain/templates';
import { Store } from '../store';
import { ApiError } from '../api-errors';
import { jevRequestTimeoutMs, type JevAnswers, type JevClient } from './jev-client';
import {
  chatClarification,
  chatQuestions,
  chatTitle,
  findChatCandidates,
  readChatPlan,
  type ChatCandidates,
} from '../../domain/jev-chat';
import { redactIdentifiers } from '../../domain/extraction/extraction';

const planQuery = z
  .object({
    period: z.enum(['this-month', 'last-month', 'this-week', 'all', 'custom']),
    from: dateSchema.nullable(),
    to: dateSchema.nullable(),
    recorder: z.string().max(24),
    cardHolder: z.string().max(24).optional(),
    spender: z.string().max(24).optional(),
    category: categorySchema.nullable(),
    merchant: z.string().max(120).nullable(),
    groupCategory: z.string().max(24).nullable().optional(),
  })
  .strict();

type Context = {
  aliases: Map<string, string | null>;
  labels: Record<string, string>;
  categoryAliases: Map<
    string,
    { id: string; name: string; baseCategory: z.infer<typeof categorySchema> }
  >;
};

export class AiService {
  constructor(
    private store: Store,
    private jev?: JevClient,
  ) {}

  private async context(userId: string, groupId: string): Promise<Context> {
    const members = await this.store.members(userId, groupId);
    const aliases = new Map<string, string | null>([
      ['all', null],
      ['me', userId],
    ]);
    const labels: Record<string, string> = { all: '전체', me: '나' };

    members.forEach((member, index) => {
      aliases.set(`member${index}`, String(member.id));
      labels[`member${index}`] = String(member.name);
    });

    const categoryAliases = new Map(
      (await this.store.groupCategories(userId, groupId)).map((category, index) => [
        `group${index}`,
        category,
      ]),
    );
    return { aliases, labels, categoryAliases };
  }

  private query(plan: z.infer<typeof planQuery>, context: Context): LedgerQuery {
    if (
      [plan.recorder, plan.cardHolder, plan.spender].some(
        alias => alias !== undefined && !context.aliases.has(alias),
      )
    )
      throw new ApiError(422, '누구의 소비를 볼지 다시 지정해 주세요.');

    const groupCategory = plan.groupCategory
      ? context.categoryAliases.get(plan.groupCategory)
      : undefined;
    if (plan.groupCategory && !groupCategory)
      throw new ApiError(422, '가계부 카테고리를 다시 지정해 주세요.');

    return querySchema.parse({
      period: plan.period,
      ...(plan.period === 'custom' ? { from: plan.from, to: plan.to } : {}),
      ownerId: context.aliases.get(plan.recorder),
      ...(plan.cardHolder !== undefined ? { payerId: context.aliases.get(plan.cardHolder) } : {}),
      ...(plan.spender !== undefined ? { consumerId: context.aliases.get(plan.spender) } : {}),
      category: groupCategory?.baseCategory ?? plan.category,
      ...(groupCategory ? { groupCategoryId: groupCategory.id } : {}),
      merchant: plan.merchant,
    });
  }

  private async askJev(
    userId: string,
    request: string,
    candidates: ChatCandidates,
  ): Promise<JevAnswers> {
    if (!this.jev?.configured())
      throw new ApiError(503, 'Jev 조회 서버를 준비 중이에요. 잠시 후 다시 질문해 주세요.');
    const budget = await this.jev.reserve(userId, 1, 'chat');

    try {
      return await budget.ask(
        { state: { request, today: seoulDate(new Date()) }, questions: chatQuestions(candidates) },
        AbortSignal.timeout(jevRequestTimeoutMs),
      );
    } catch (error) {
      if (error instanceof ApiError) throw error;
      // Never expose upstream response bodies or the request text.
      throw new ApiError(503, 'Jev 조회를 완료하지 못했어요. 잠시 후 다시 시도하세요.');
    } finally {
      await budget.finish();
    }
  }

  async chat(userId: string, groupId: string, prompt: string) {
    const context = await this.context(userId, groupId);
    const request = redactIdentifiers(prompt);

    const candidates = findChatCandidates({
      request,
      today: seoulDate(new Date()),
      members: [...context.aliases.keys()]
        .filter(alias => alias.startsWith('member'))
        .map(alias => ({ alias, name: context.labels[alias] })),
      groupCategories: [...context.categoryAliases].map(([alias, { name }]) => ({ alias, name })),
    });

    const plan = readChatPlan(await this.askJev(userId, request, candidates), candidates);
    // Recheck membership after inference: a user may leave while the model runs.
    await this.store.member(userId, groupId);
    if (!plan.answerable) return { text: chatClarification };
    const query = this.query(plan.query, context);

    for (const person of [query.ownerId, query.payerId, query.consumerId])
      if (person) await this.store.member(person, groupId);

    const allRows = await this.store.transactions(userId, groupId);
    const rows = selectTransactions(allRows, query);
    const missingConsumer = query.consumerId
      ? selectTransactions(allRows, { ...query, consumerId: undefined }).filter(t => !t.consumerId)
          .length
      : 0;
    const missingPayer = query.payerId
      ? selectTransactions(allRows, { ...query, payerId: undefined }).filter(t => !t.payerId).length
      : 0;
    const summary = summarize(rows);
    const [from, to] = bounds(query, new Date());
    // Resolve by the original ID: renaming/archiving can reorder aliases during inference.
    const categoryLabel = query.groupCategoryId
      ? (await this.store.groupCategory(userId, groupId, query.groupCategoryId)).name
      : query.category;
    const scope = `기록: ${context.labels[plan.query.recorder]}${plan.query.cardHolder && plan.query.cardHolder !== 'all' ? ' · 카드: ' + context.labels[plan.query.cardHolder] : ''}${plan.query.spender && plan.query.spender !== 'all' ? ' · 소비: ' + context.labels[plan.query.spender] : ''} · ${query.period === 'all' ? '전체 기간' : from + ' ~ ' + to}${categoryLabel ? ' · ' + categoryLabel : ''}${query.merchant ? ' · ' + query.merchant : ''}`;
    const text = `${scope}\n${rows.length}건, 취소를 반영한 소비 합계는 ${summary.total.toLocaleString('ko-KR')}원이에요.${missingConsumer ? '\n소비자 미확인 ' + missingConsumer + '건은 이 조회에서 제외했어요.' : ''}${missingPayer ? '\n카드 소유자 미확인 ' + missingPayer + '건은 이 조회에서 제외했어요.' : ''}`;

    return {
      text,
      widget: {
        ...newWidget(
          plan.kind,
          chatTitle({
            query: plan.query,
            kind: plan.kind,
            subject: categoryLabel ?? query.merchant ?? null,
          }),
        ),
        query,
      },
      query,
      summary,
      transactions: rows.slice(0, 50),
      truncated: rows.length > 50,
    };
  }
}
