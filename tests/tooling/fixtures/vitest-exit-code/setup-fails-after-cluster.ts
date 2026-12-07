import type { TestProject } from 'vitest/node';

/** Runs after the cluster setup: prints the cluster's port, then rejects unhandled, which makes Vitest exit without teardown. */
export default function failAfterClusterStarts(project: TestProject): void {
  const { port } = new URL(project.getProvidedContext().postgresTestUrl);
  process.stdout.write(`cluster-port=${port}\n`);
  void Promise.reject(new Error('An unhandled rejection on purpose, after the cluster started.'));
}
