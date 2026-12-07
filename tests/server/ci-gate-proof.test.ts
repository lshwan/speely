import { expect, it } from 'vitest';

it('fails on purpose so CI shows both Vitest jobs failing', () => {
  expect('failing').toBe('passing');
});
