import { expect, it } from 'vitest';
import { categorySchema } from '../../domain/contracts';
import {
  categoryCriteria,
  categoryCriteriaCharacterLimit,
} from '../../domain/jev-category-examples';

it('gives every category, and only categories, a description and examples', () => {
  expect(Object.keys(categoryCriteria).sort()).toEqual([...categorySchema.options].sort());

  for (const criterion of Object.values(categoryCriteria)) {
    expect(criterion.what.length).toBeGreaterThan(0);
    expect(criterion.examples.length).toBeGreaterThan(0);
  }
});

it('files each example merchant under exactly one category', () => {
  const examples = Object.values(categoryCriteria).flatMap(criterion => criterion.examples);
  expect(new Set(examples).size).toBe(examples.length);
});

it('keeps the criteria sent with every request small', () => {
  expect(JSON.stringify(categoryCriteria).length).toBeLessThanOrEqual(
    categoryCriteriaCharacterLimit,
  );
});
