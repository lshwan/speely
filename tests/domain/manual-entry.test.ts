import { expect, it } from 'vitest';
import { transactionInputSchema } from '../../domain/contracts';
import { manualFieldProblems } from '../../domain/manual-entry';

const manualRecord = {
  payerId: null,
  consumerId: null,
  clientId: '00000000-0000-4000-8000-000000000001',
  merchant: '합성식당',
  issuer: '합성카드',
  amount: 9000,
  currency: 'KRW',
  date: '2026-12-11',
  time: null,
  kind: 'purchase',
  installments: 1,
  category: '식비',
  groupCategoryId: null,
  classification: 'confirmed',
  source: 'manual',
  sourceKey: null,
  refundOf: null,
};

function problemsOf(changes: Record<string, unknown>) {
  const parsed = transactionInputSchema.safeParse({ ...manualRecord, ...changes });
  return parsed.success ? {} : manualFieldProblems(parsed.error.issues);
}

it('a record that saves marks no field', () => {
  expect(problemsOf({})).toEqual({});
});

it('spaces-only merchant and card fields count as empty and are each named', () => {
  expect(problemsOf({ merchant: '   ', issuer: '  ' })).toEqual({
    merchant: '가맹점을 입력하세요.',
    issuer: '결제 수단을 입력하세요.',
  });
});

it('names amount, date, time and installments with their own reasons', () => {
  expect(problemsOf({ amount: Number.NaN, date: '', time: '25:00', installments: 0 })).toEqual({
    amount: '금액을 입력하세요.',
    date: '날짜를 고르세요.',
    time: '시간을 확인하세요.',
    installments: '할부는 1~60개월이에요.',
  });
});

it('leaves fields the form does not show unmarked', () => {
  expect(manualFieldProblems([{ path: ['classification'] }, { path: [] }])).toEqual({});
});
