import { z } from 'zod';
import {
  categorySchema,
  dateSchema,
  periodSchema,
  querySchema,
  type LedgerQuery,
} from './contracts';

/** A ledger query as a model plans it: people and household categories named by alias, never by id. */
export const planQuerySchema = z
  .object({
    period: periodSchema,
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

export type PlanQuery = z.infer<typeof planQuerySchema>;

export type PlanCategory = {
  readonly id: string;
  readonly name: string;
  readonly baseCategory: z.infer<typeof categorySchema>;
};

/** The aliases a plan may name; `null` is everyone. */
export type PlanAliases = {
  readonly people: ReadonlyMap<string, string | null>;
  readonly categories: ReadonlyMap<string, PlanCategory>;
};

export type PlanQueryResolution =
  | { readonly type: 'resolved'; readonly query: LedgerQuery }
  | { readonly type: 'refused'; readonly message: string };

export function resolvePlanQuery(plan: PlanQuery, aliases: PlanAliases): PlanQueryResolution {
  const named = [plan.recorder, plan.cardHolder, plan.spender];
  if (named.some(alias => alias !== undefined && !aliases.people.has(alias)))
    return { type: 'refused', message: '누구의 소비를 볼지 다시 지정해 주세요.' };

  const groupCategory = plan.groupCategory ? aliases.categories.get(plan.groupCategory) : undefined;
  if (plan.groupCategory && !groupCategory)
    return { type: 'refused', message: '가계부 카테고리를 다시 지정해 주세요.' };

  const query = querySchema.safeParse({
    period: plan.period,
    ...(plan.period === 'custom' ? { from: plan.from, to: plan.to } : {}),
    ownerId: aliases.people.get(plan.recorder),
    ...(plan.cardHolder !== undefined ? { payerId: aliases.people.get(plan.cardHolder) } : {}),
    ...(plan.spender !== undefined ? { consumerId: aliases.people.get(plan.spender) } : {}),
    category: groupCategory?.baseCategory ?? plan.category,
    ...(groupCategory ? { groupCategoryId: groupCategory.id } : {}),
    merchant: plan.merchant,
  });
  if (!query.success) return { type: 'refused', message: '조회 기간과 조건을 다시 지정해 주세요.' };
  return { type: 'resolved', query: query.data };
}
