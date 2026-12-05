import { bounds, seoulDate, selectShares, shareTransactions, summarize } from '../../domain/ledger';
import { newWidget } from '../../domain/templates';
import { Store } from '../store';
import { ApiError } from '../api-errors';
import { listTransactions } from '../ledger/service';
import type { AccountId, LedgerId } from '../ids';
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
import { resolvePlanQuery, type PlanAliases, type PlanQuery } from '../../domain/plan-query';
import type { LedgerQuery } from '../../domain/contracts';
import {
  findGroupCategory,
  listGroupCategories,
  listLedgerMembers,
  requireLedgerMember,
} from '../groups/service';

type Context = PlanAliases & { labels: Record<string, string> };

export class AiService {
  constructor(
    private store: Store,
    private jev?: JevClient,
  ) {}

  private async context(userId: string, groupId: string): Promise<Context> {
    const members = await listLedgerMembers(this.store, userId, groupId);
    const people = new Map<string, string | null>([
      ['all', null],
      ['me', userId],
    ]);
    const labels: Record<string, string> = { all: '전체', me: '나' };

    members.forEach((member, index) => {
      people.set(`member${index}`, String(member.id));
      labels[`member${index}`] = String(member.name);
    });

    const categories = new Map(
      (await listGroupCategories(this.store, userId, groupId)).map((category, index) => [
        `group${index}`,
        category,
      ]),
    );
    return { people, labels, categories };
  }

  private query(plan: PlanQuery, context: Context): LedgerQuery {
    const resolution = resolvePlanQuery(plan, context);
    if (resolution.type === 'refused') throw new ApiError(422, resolution.message);
    return resolution.query;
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

  async chat(userId: AccountId, groupId: LedgerId, prompt: string) {
    const context = await this.context(userId, groupId);
    const request = redactIdentifiers(prompt);

    const candidates = findChatCandidates({
      request,
      today: seoulDate(new Date()),
      members: [...context.people.keys()]
        .filter(alias => alias.startsWith('member'))
        .map(alias => ({ alias, name: context.labels[alias] })),
      groupCategories: [...context.categories].map(([alias, { name }]) => ({ alias, name })),
    });

    const plan = readChatPlan(await this.askJev(userId, request, candidates), candidates);
    // Recheck membership after inference: a user may leave while the model runs.
    await requireLedgerMember(this.store, userId, groupId);
    if (!plan.answerable) return { text: chatClarification };
    const query = this.query(plan.query, context);

    for (const person of [query.ownerId, query.payerId, query.consumerId])
      if (person) await requireLedgerMember(this.store, person, groupId);

    const allRows = await listTransactions(this.store, userId, groupId);
    const shares = selectShares(allRows, query);
    const rows = shareTransactions(shares);
    const missingConsumer = query.consumerId
      ? shareTransactions(selectShares(allRows, { ...query, consumerId: undefined })).filter(
          t => !t.consumerId,
        ).length
      : 0;
    const missingPayer = query.payerId
      ? shareTransactions(selectShares(allRows, { ...query, payerId: undefined })).filter(
          t => !t.payerId,
        ).length
      : 0;
    const summary = summarize(shares);
    const [from, to] = bounds(query, new Date());
    // Resolve by the original ID: renaming/archiving can reorder aliases during inference.
    const categoryLabel = query.groupCategoryId
      ? (
          await findGroupCategory(this.store, {
            accountId: userId,
            ledgerId: groupId,
            categoryId: query.groupCategoryId,
          })
        ).name
      : query.category;
    const scope = `기록: ${context.labels[plan.query.recorder]}${plan.query.cardHolder && plan.query.cardHolder !== 'all' ? ' · 카드: ' + context.labels[plan.query.cardHolder] : ''}${plan.query.spender && plan.query.spender !== 'all' ? ' · 소비: ' + context.labels[plan.query.spender] : ''} · ${query.period === 'all' ? '전체 기간' : from + ' ~ ' + to}${categoryLabel ? ' · ' + categoryLabel : ''}${query.merchant ? ' · ' + query.merchant : ''}`;
    const text = `${scope}\n${rows.length}건, 취소를 반영한 소비 합계는 ${summary.total.toLocaleString('ko-KR')}원이에요.${missingConsumer ? '\n소비자 미확인 ' + missingConsumer + '건은 이 조회에서 제외했어요.' : ''}${missingPayer ? '\n카드 소유자 미확인 ' + missingPayer + '건은 이 조회에서 제외했어요.' : ''}`;

    return {
      text,
      widget: {
        ...newWidget(
          plan.kind,
          chatTitle({
            query,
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
