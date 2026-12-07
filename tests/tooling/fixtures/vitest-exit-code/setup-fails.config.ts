import { defineConfig } from 'vitest/config';
import repositoryConfig from '../../../../vitest.config';

/** The repository's Vitest config with a second global setup that fails once the Postgres cluster is up. */
export default defineConfig({
  ...repositoryConfig,
  test: {
    ...repositoryConfig.test,
    include: ['tests/tooling/fixtures/vitest-exit-code/always-fails.check.ts'],
    globalSetup: [
      'tests/db/postgres-test-cluster.ts',
      'tests/tooling/fixtures/vitest-exit-code/setup-fails-after-cluster.ts',
    ],
  },
});
