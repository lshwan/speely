import { expect, it } from 'vitest';
import { requireJevKey } from '../../scripts/operations/jev-key';

it('hands a harness the key from the environment', () => {
  expect(requireJevKey({ TYPESAFE_API_KEY: 'staging-key' }, 'The browser suite')).toBe(
    'staging-key',
  );
});

it('stops a run without a key, naming the run and what to set', () => {
  for (const environment of [{}, { TYPESAFE_API_KEY: '' }])
    expect(() => requireJevKey(environment, 'The iOS suite')).toThrow(
      'The iOS suite runs against the real Jev: set TYPESAFE_API_KEY to a non-production (staging or dev) Typesafe key',
    );
});
