import { describe, expect, it } from 'vitest';
import { resolvePlanQuery, type PlanAliases, type PlanQuery } from '../../domain/plan-query';

const memberId = '2f31e4d6-8d39-4a62-b040-bb593e7276c3';
const categoryId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

const aliases: PlanAliases = {
  people: new Map([
    ['all', null],
    ['member0', memberId],
  ]),
  categories: new Map([['group0', { id: categoryId, name: '아이 간식', baseCategory: '식비' }]]),
};

const plan: PlanQuery = {
  period: 'this-month',
  from: null,
  to: null,
  recorder: 'all',
  category: null,
  merchant: null,
};

describe('resolvePlanQuery', () => {
  it('turns aliases into ids and a household category into its base category', () => {
    expect(
      resolvePlanQuery({ ...plan, cardHolder: 'member0', groupCategory: 'group0' }, aliases),
    ).toEqual({
      type: 'resolved',
      query: {
        period: 'this-month',
        ownerId: null,
        payerId: memberId,
        category: '식비',
        groupCategoryId: categoryId,
        merchant: null,
      },
    });
  });

  it('keeps custom dates and ignores dates planned for a relative period', () => {
    expect(
      resolvePlanQuery(
        { ...plan, period: 'custom', from: '2026-09-01', to: '2026-09-15' },
        aliases,
      ),
    ).toMatchObject({ type: 'resolved', query: { from: '2026-09-01', to: '2026-09-15' } });
    expect(resolvePlanQuery({ ...plan, from: '2026-09-01', to: '2026-09-15' }, aliases)).toEqual({
      type: 'resolved',
      query: { period: 'this-month', ownerId: null, category: null, merchant: null },
    });
  });

  it('refuses unknown people, unknown categories and a custom period without dates', () => {
    expect(resolvePlanQuery({ ...plan, spender: 'member9' }, aliases)).toEqual({
      type: 'refused',
      message: '누구의 소비를 볼지 다시 지정해 주세요.',
    });
    expect(resolvePlanQuery({ ...plan, groupCategory: 'group9' }, aliases)).toEqual({
      type: 'refused',
      message: '가계부 카테고리를 다시 지정해 주세요.',
    });
    expect(resolvePlanQuery({ ...plan, period: 'custom', from: '2026-09-01' }, aliases)).toEqual({
      type: 'refused',
      message: '조회 기간과 조건을 다시 지정해 주세요.',
    });
  });
});
