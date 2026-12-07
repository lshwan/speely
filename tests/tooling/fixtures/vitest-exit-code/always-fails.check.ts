import { expect, it } from 'vitest';

it('fails on purpose, so the run that holds it must exit non-zero', () => {
  expect('failing').toBe('passing');
});
