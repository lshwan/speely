import { describe, expect, it } from 'vitest';
import { ledgerDatabaseSettings, openLedgerDatabase } from '../../server/ledger-database';
import { Store } from '../../server/store';
import { createPostgresTestLedger, testDialects } from '../db/test-databases';

const password = 'p@ss/word:with#marks';

describe('ledger database settings', () => {
  it('keeps the SQLite ledger unless a Postgres server is named', () => {
    expect(ledgerDatabaseSettings({})).toEqual({ type: 'sqlite', path: '.data/speely.sqlite' });
    expect(
      ledgerDatabaseSettings({ SPEELY_DB: '/data/speely.sqlite', SPEELY_DATABASE_URL: '' }),
    ).toEqual({
      type: 'sqlite',
      path: '/data/speely.sqlite',
    });
  });

  it('opens Postgres with the password from its own setting, encoded into the connection string', () => {
    const settings = ledgerDatabaseSettings({
      SPEELY_DATABASE_URL: 'postgres://speely@10.10.0.5:5432/speely',
      SPEELY_DATABASE_PASSWORD: password,
      SPEELY_DATABASE_SCHEMA: 'ledger',
    });

    expect(settings).toMatchObject({ type: 'postgres', schema: 'ledger', maxConnections: 10 });
    if (settings.type !== 'postgres') throw new Error('Expected Postgres settings.');
    expect(decodeURIComponent(new URL(settings.connectionString).password)).toBe(password);
    expect(new URL(settings.connectionString).host).toBe('10.10.0.5:5432');
  });

  it.each([
    [
      'both ledgers named',
      {
        SPEELY_DB: '/data/speely.sqlite',
        SPEELY_DATABASE_URL: 'postgres://speely@db/speely',
        SPEELY_DATABASE_SCHEMA: 'ledger',
      },
      'not both',
    ],
    ['no schema', { SPEELY_DATABASE_URL: 'postgres://speely@db/speely' }, 'SPEELY_DATABASE_SCHEMA'],
    [
      'a password inside the URL',
      {
        SPEELY_DATABASE_URL: `postgres://speely:${password}@db/speely`,
        SPEELY_DATABASE_SCHEMA: 'ledger',
      },
      'SPEELY_DATABASE_PASSWORD',
    ],
    ['Postgres settings without a server', { SPEELY_DATABASE_PASSWORD: password }, 'not set'],
    [
      'a password as a query parameter',
      {
        SPEELY_DATABASE_URL: `postgres://speely@db/speely?password=${encodeURIComponent(password)}`,
        SPEELY_DATABASE_PASSWORD: 'from-secret-manager',
        SPEELY_DATABASE_SCHEMA: 'ledger',
      },
      'no query parameters',
    ],
    [
      'a query parameter that redirects the connection',
      {
        SPEELY_DATABASE_URL: 'postgres://speely@db/speely?host=elsewhere&sslmode=disable',
        SPEELY_DATABASE_SCHEMA: 'ledger',
      },
      'no query parameters',
    ],
    [
      'a URL fragment',
      {
        SPEELY_DATABASE_URL: 'postgres://speely@db/speely#ledger',
        SPEELY_DATABASE_SCHEMA: 'ledger',
      },
      'no query parameters',
    ],
    [
      'a schema that is not a plain name',
      {
        SPEELY_DATABASE_URL: 'postgres://speely@db/speely',
        SPEELY_DATABASE_SCHEMA: 'public; DROP',
      },
      'SPEELY_DATABASE_SCHEMA',
    ],
    [
      'a URL of another kind',
      { SPEELY_DATABASE_URL: 'https://db/speely', SPEELY_DATABASE_SCHEMA: 'ledger' },
      'SPEELY_DATABASE_URL',
    ],
  ])('refuses %s without echoing the password', (_case, environment, reason) => {
    expect(() => ledgerDatabaseSettings(environment)).toThrow(reason);
    try {
      ledgerDatabaseSettings(environment);
    } catch (error) {
      expect(String(error)).not.toContain('word:with');
    }
  });
});

describe.runIf(testDialects.includes('postgres'))('ledger database on Postgres', () => {
  it('opens and migrates the named schema', async () => {
    const ledger = await createPostgresTestLedger();
    const url = new URL(ledger.connectionString);
    const clusterPassword = decodeURIComponent(url.password);
    url.password = '';
    const store = await Store.open(
      await openLedgerDatabase(
        ledgerDatabaseSettings({
          SPEELY_DATABASE_URL: url.href,
          SPEELY_DATABASE_PASSWORD: clusterPassword,
          SPEELY_DATABASE_SCHEMA: ledger.schema,
          SPEELY_DATABASE_MAX_CONNECTIONS: '2',
        }),
        () => {},
      ),
    );

    try {
      expect(store.db.dialect).toBe('postgres');
      expect(await store.db.prepare('SELECT current_schema() AS name').get()).toEqual({
        name: ledger.schema,
      });
    } finally {
      await store.close();
    }
  });
});
