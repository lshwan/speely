import { it, expect } from 'vitest';
import { sameDesignContent } from '../../domain/design-equality';
import { template } from '../../domain/templates';

it('ignores JSON object key order but preserves widget order and rejects invalid documents', () => {
  const a = template('peach');
  const reverse = (value: any): any =>
    Array.isArray(value)
      ? value.map(reverse)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .reverse()
              .map(([key, item]) => [key, reverse(item)]),
          )
        : value;

  const b = reverse(a);
  expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  expect(sameDesignContent(a, b)).toBe(true);

  expect(sameDesignContent(a, { ...b, theme: 'sage' })).toBe(false);
  expect(sameDesignContent(a, { ...b, widgets: [...b.widgets].reverse() })).toBe(false);
  expect(sameDesignContent(a, { ...b, unexpected: 'field' })).toBe(false);
  expect(sameDesignContent(a, null)).toBe(false);
});
