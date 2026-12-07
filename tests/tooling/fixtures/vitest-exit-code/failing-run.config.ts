import { defineConfig } from 'vitest/config';
import repositoryConfig from '../../../../vitest.config';

/** The repository's Vitest config, global setup included, narrowed to one test that always fails. */
export default defineConfig({
  ...repositoryConfig,
  test: {
    ...repositoryConfig.test,
    include: ['tests/tooling/fixtures/vitest-exit-code/always-fails.check.ts'],
  },
});
