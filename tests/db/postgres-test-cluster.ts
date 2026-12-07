import type EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The cluster's test database; each test ledger is a schema in it. Empty when Postgres is off. */
    postgresTestUrl: string;
  }
}

const testDatabaseName = 'speely_tests';
const embeddedPostgresExitEvents = ['beforeExit', 'exit'] as const;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise<void>(resolve => server.close(() => resolve()));
  if (!address || typeof address === 'string') throw new Error('No TCP port was assigned.');
  return address.port;
}

/**
 * Loads embedded-postgres without the normal-exit hooks its import installs: on `beforeExit` they call
 * `process.exit(0)`, which replaces Vitest's failing exit code. The teardown below stops the cluster instead.
 */
async function importEmbeddedPostgres(): Promise<typeof EmbeddedPostgres> {
  const listenersBefore = embeddedPostgresExitEvents.map(event => process.listeners(event));
  const { default: embeddedPostgres } = await import('embedded-postgres');
  embeddedPostgresExitEvents.forEach((event, index) => {
    for (const listener of process.listeners(event))
      if (!listenersBefore[index].includes(listener)) process.removeListener(event, listener);
  });
  return embeddedPostgres;
}

async function createTestDatabase(adminUrl: string): Promise<string> {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${testDatabaseName}`);
  } finally {
    await admin.end();
  }

  const testUrl = new URL(adminUrl);
  testUrl.pathname = `/${testDatabaseName}`;
  return testUrl.href;
}

/** Starts a throwaway Postgres cluster when SPEELY_TEST_DATABASE=postgres; tests reach it by `inject`. */
export default async function startPostgresTestCluster(
  project: TestProject,
): Promise<(() => Promise<void>) | undefined> {
  if (process.env.SPEELY_TEST_DATABASE !== 'postgres') {
    project.provide('postgresTestUrl', '');
    return undefined;
  }

  const directory = await mkdtemp(join(tmpdir(), 'speely-postgres-')),
    password = randomBytes(16).toString('hex'),
    port = await freePort();
  const PostgresCluster = await importEmbeddedPostgres();
  const cluster = new PostgresCluster({
    databaseDir: join(directory, 'data'),
    port,
    user: 'speely',
    password,
    persistent: false,
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
    postgresFlags: ['-c', 'max_connections=500', '-c', 'fsync=off'],
    onLog: () => {},
  });

  const stopClusterOnExit = () => {
    // A hard exit skips the teardown; stop() sends postgres its SIGINT before its first await.
    void cluster.stop();
  };
  process.once('exit', stopClusterOnExit);

  try {
    await cluster.initialise();
    await cluster.start();
    const adminUrl = `postgres://speely:${password}@127.0.0.1:${port}/postgres`;
    project.provide('postgresTestUrl', await createTestDatabase(adminUrl));
  } catch (error) {
    process.removeListener('exit', stopClusterOnExit);
    await cluster.stop();
    await rm(directory, { recursive: true, force: true });
    throw error;
  }

  return async () => {
    process.removeListener('exit', stopClusterOnExit);
    await cluster.stop();
    await rm(directory, { recursive: true, force: true });
  };
}
