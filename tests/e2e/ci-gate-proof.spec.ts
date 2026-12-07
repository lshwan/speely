import { test, expect } from '@playwright/test';

test('temporary failing proof that one failing shard fails browser-e2e', () => {
  expect(1).toBe(2);
});
