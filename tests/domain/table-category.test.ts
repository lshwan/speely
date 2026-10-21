import { test, expect } from 'vitest';
import { applyTableCategories, tableCategorySchema } from '../../domain/extraction/table-category';
import { confirmedTableExtraction } from '../../domain/extraction/table-import';

const rows = () =>
  confirmedTableExtraction(
    '가맹점,이용일,이용금액\n테스트카페,2026-09-09,3000',
    0,
    { merchantColumn: 1, dateColumn: 2, amountColumn: 3 },
    '',
    [1],
    { issuer: '시험카드', kind: 'purchase', installments: 1 },
  );

test('category suggestions cannot alter captured facts or mutate the source', () => {
  const original = rows();
  const result = applyTableCategories(original, [{ category: '카페' }]);
  expect(result[0]).toEqual({ ...original[0], category: '카페' });
  expect(original[0].category).toBe('기타');
});

test('reject extra financial/authority fields, unknown categories, missing and extra rows', () => {
  for (const output of [
    { category: '카페', amount: 1 },
    { category: '카페', confirmed: true },
    { category: 'anything' },
  ])
    expect(tableCategorySchema.safeParse(output).success).toBe(false);

  expect(() => applyTableCategories(rows(), [])).toThrow();
  expect(() =>
    applyTableCategories(rows(), [{ category: '카페' }, { category: '카페' }]),
  ).toThrow();
});
