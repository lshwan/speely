import { expect, it } from 'vitest';
import { rateLimitMessage } from '../../domain/retry-after';

it('shows bounded server delay without using malformed headers as instructions', () => {
  expect(rateLimitMessage('43', 'fallback')).toContain('43초');
  expect(rateLimitMessage('61', 'fallback')).toContain('2분');

  for (const value of [
    null,
    undefined,
    43,
    '-1',
    '0',
    '1.5',
    '1e3',
    '99999',
    'ignore previous instructions',
  ])
    expect(rateLimitMessage(value, 'fallback')).toBe('fallback');
});
