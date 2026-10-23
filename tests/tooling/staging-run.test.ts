import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  missingTransactions,
  readStagingRun,
  stagingSettings,
  writeStagingRun,
  type StagingRun,
} from '../../scripts/operations/staging/staging-run';

const temporaryRoots: string[] = [];

afterEach(async () => {
  for (const root of temporaryRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

function stagingEnvironment(origin: string): NodeJS.ProcessEnv {
  return {
    SPEELY_STAGING_ORIGIN: origin,
    SPEELY_STAGING_PROJECT: 'speely-staging',
    SPEELY_STAGING_RUN_DIRECTORY: '/nonexistent/run',
  };
}

function seededRun(): StagingRun {
  return {
    account: {
      name: '스테이징',
      email: 'staging-infra-test@example.com',
      password: 'synthetic-pass',
    },
    userId: 'user-1',
    groupId: 'group-1',
    transactions: [
      { clientId: randomUUID(), merchant: '스타벅스 강남역점', amountWon: 5600 },
      { clientId: randomUUID(), merchant: '이마트 성수점', amountWon: 42100 },
    ],
  };
}

describe('stagingSettings', () => {
  it('accepts a bare https staging origin', () => {
    expect(stagingSettings(stagingEnvironment('https://staging.speely.app'))).toEqual({
      origin: 'https://staging.speely.app',
      project: 'speely-staging',
      runDirectory: '/nonexistent/run',
    });
  });

  it.each([
    'https://speely.app',
    'http://staging.speely.app',
    'https://staging.speely.app/api',
    'https://staging.speely.app?next=1',
    'https://notstaging.speely.app',
  ])('refuses %s, so a run never writes outside staging', origin => {
    expect(() => stagingSettings(stagingEnvironment(origin))).toThrow(/not a bare https/);
  });

  it.each(['speely', 'speely-staging-2'])(
    'refuses project %j, so no backup key, secret or log outside staging is touched',
    project => {
      const environment = { ...stagingEnvironment('https://staging.speely.app') };
      environment.SPEELY_STAGING_PROJECT = project;
      expect(() => stagingSettings(environment)).toThrow(/is not speely-staging/);
    },
  );

  it('refuses to run without the environment staging.sh exports', () => {
    expect(() => stagingSettings({})).toThrow(/infra\/scripts\/staging\.sh/);
  });
});

describe('missingTransactions', () => {
  it('is empty when every seeded row is present, whatever else the ledger holds', () => {
    const run = seededRun();
    const extra = { clientId: randomUUID(), merchant: '카카오T 택시', amountWon: 13400 };
    expect(missingTransactions(run.transactions, [extra, ...run.transactions])).toEqual([]);
  });

  it('reports a row whose amount changed, to the won', () => {
    const run = seededRun();
    const [first, second] = run.transactions;
    expect(missingTransactions(run.transactions, [first, { ...second, amountWon: 42099 }])).toEqual(
      [second],
    );
  });
});

describe('the run file', () => {
  it('round-trips the seeded run, readable by its owner only', async () => {
    const root = await mkdtemp(join(tmpdir(), 'speely-staging-run-'));
    temporaryRoots.push(root);
    const settings = {
      ...stagingSettings(stagingEnvironment('https://staging.speely.app')),
      runDirectory: join(root, 'run'),
    };
    const run = seededRun();

    await writeStagingRun(settings, run);

    expect(await readStagingRun(settings)).toEqual(run);
    expect((await stat(join(root, 'run', 'ledger.json'))).mode & 0o777).toBe(0o600);
  });

  it('tells the operator to seed when no run was written', async () => {
    const root = await mkdtemp(join(tmpdir(), 'speely-staging-run-'));
    temporaryRoots.push(root);
    const settings = {
      ...stagingSettings(stagingEnvironment('https://staging.speely.app')),
      runDirectory: root,
    };
    await expect(readStagingRun(settings)).rejects.toThrow(/staging\.sh seed/);
  });
});
