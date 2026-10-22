import { defineConfig } from 'vitest/config';

// A key exported in the developer's shell must never send test requests to the real Jev; tests that need one stub it.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 15000,
    env: { TYPESAFE_API_KEY: '' },
    globalSetup: ['tests/db/postgres-test-cluster.ts'],
  },
});
