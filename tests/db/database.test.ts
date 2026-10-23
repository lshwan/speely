import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { describe, expect, inject, it } from 'vitest';
import { DatabaseUsageError, type Database, type SqlDialect } from '../../db/database';
import {
  createPostgresTestLedger,
  openEmptyTestDatabase,
  openPostgresTestDatabase,
  testDialects,
} from './test-databases';

const notesTable: Readonly<Record<SqlDialect, string>> = {
  sqlite: 'CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT NOT NULL)',
  postgres:
    'CREATE TABLE notes(id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, body TEXT NOT NULL)',
};

async function withNotes(dialect: SqlDialect, test: (database: Database) => Promise<void>) {
  const database = await openEmptyTestDatabase(dialect);

  try {
    await database.exec(notesTable[dialect]);
    await test(database);
  } finally {
    await database.close();
  }
}

const noteCount = async (database: Database) =>
  Number((await database.prepare('SELECT COUNT(*) AS n FROM notes').get())?.n);

function hold(): { held: Promise<void>; release: () => void } {
  let release = () => {};
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  return { held, release };
}

describe.each(testDialects)('%s database', dialect => {
  it('reports the rows a statement changed', async () => {
    await withNotes(dialect, async database => {
      await database.prepare('INSERT INTO notes(body) VALUES(?),(?)').run('첫째', '둘째');
      expect(await database.prepare('UPDATE notes SET body=?').run('바뀜')).toEqual({ changes: 2 });
      expect(await database.prepare('SELECT body FROM notes WHERE id=?').get(99)).toBeUndefined();
    });
  });

  it('binds ? and ?N parameters and leaves question marks in quoted text and comments alone', async () => {
    await withNotes(dialect, async database => {
      await database.prepare("INSERT INTO notes(body) VALUES('물음표?')").run();
      await database.prepare('INSERT INTO notes(body) VALUES(?1),(?1),(?2)').run('같음', '다름');

      expect(
        await database
          .prepare("SELECT body, 'x?' AS mark FROM notes WHERE body<>? ORDER BY id")
          .all('다름'),
      ).toEqual([
        { body: '물음표?', mark: 'x?' },
        { body: '같음', mark: 'x?' },
        { body: '같음', mark: 'x?' },
      ]);
      expect(
        await database
          .prepare("SELECT body /* why? */ FROM notes -- which?\nWHERE body=? AND 'a''?'<>?")
          .all('다름', 'b'),
      ).toEqual([{ body: '다름' }]);
    });
  });

  it('reads integers, counts and comparisons as numbers', async () => {
    await withNotes(dialect, async database => {
      await database.prepare('INSERT INTO notes(body) VALUES(?)').run('하나');

      expect(
        await database
          .prepare('SELECT COUNT(*) AS total, MAX(id) AS last, 1=1 AS yes FROM notes')
          .get(),
      ).toEqual({ total: 1, last: 1, yes: 1 });
    });
  });

  it('rolls back every statement of failed work and rethrows its error', async () => {
    await withNotes(dialect, async database => {
      const failure = new Error('synthetic failure');

      await expect(
        database.atomic(async () => {
          await database.prepare('INSERT INTO notes(body) VALUES(?)').run('남으면 안 됨');
          throw failure;
        }),
      ).rejects.toBe(failure);
      expect(await noteCount(database)).toBe(0);
    });
  });

  it('never shows uncommitted work outside the transaction and holds outside writes until it commits', async () => {
    await withNotes(dialect, async database => {
      const { held, release } = hold();
      let started = () => {};
      const inside = new Promise<void>(resolve => {
        started = resolve;
      });
      const transaction = database.atomic(async () => {
        await database.prepare('INSERT INTO notes(body) VALUES(?)').run('트랜잭션 안');
        started();
        await held;
        await database.prepare('INSERT INTO notes(body) VALUES(?)').run('트랜잭션 끝');
      });

      await inside;
      const outsideRead = noteCount(database),
        outsideWrite = database.prepare('INSERT INTO notes(body) VALUES(?)').run('밖');

      release();
      await Promise.all([transaction, outsideWrite]);
      expect([0, 2, 3]).toContain(await outsideRead);
      expect(await database.prepare('SELECT body FROM notes ORDER BY id').all()).toEqual([
        { body: '트랜잭션 안' },
        { body: '트랜잭션 끝' },
        { body: '밖' },
      ]);
    });
  });

  it('runs concurrent transactions one at a time', async () => {
    await withNotes(dialect, async database => {
      const order: string[] = [];
      const record = (label: string) =>
        database.atomic(async () => {
          order.push(`${label} start`);
          await database.prepare('INSERT INTO notes(body) VALUES(?)').run(label);
          order.push(`${label} end`);
        });

      await Promise.all([record('first'), record('second')]);
      expect([
        ['first start', 'first end', 'second start', 'second end'],
        ['second start', 'second end', 'first start', 'first end'],
      ]).toContainEqual(order);
    });
  });

  it('reads one committed moment for the whole snapshot while a writer commits', async () => {
    await withNotes(dialect, async database => {
      await database.prepare('INSERT INTO notes(body) VALUES(?)').run('전');
      const firstRead = hold();
      const writerStarted = hold();

      const snapshot = database.snapshot(async () => {
        const before = await noteCount(database);
        firstRead.release();
        await writerStarted.held;
        return [before, await noteCount(database)];
      });

      await firstRead.held;
      const write = database.atomic(() =>
        database.prepare('INSERT INTO notes(body) VALUES(?)').run('후'),
      );
      // Postgres commits the write meanwhile; SQLite's single connection holds it until the snapshot ends.
      await Promise.race([write, new Promise(resolve => setTimeout(resolve, 200))]);
      writerStarted.release();

      expect(await snapshot).toEqual([1, 1]);
      await write;
      expect(await noteCount(database)).toBe(2);
    });
  });

  it('refuses writes inside a snapshot and keeps the table as it was', async () => {
    await withNotes(dialect, async database => {
      await expect(
        database.snapshot(() => database.prepare('INSERT INTO notes(body) VALUES(?)').run('쓰기')),
      ).rejects.toThrow();
      expect(await noteCount(database)).toBe(0);
      await database.prepare('INSERT INTO notes(body) VALUES(?)').run('다음');
      expect(await noteCount(database)).toBe(1);
    });
  });

  it('refuses a snapshot and a transaction nested in each other', async () => {
    await withNotes(dialect, async database => {
      await expect(database.atomic(async () => database.snapshot(async () => 1))).rejects.toThrow(
        DatabaseUsageError,
      );
      await expect(database.snapshot(async () => database.atomic(async () => 1))).rejects.toThrow(
        DatabaseUsageError,
      );
    });
  });

  it('refuses nested transactions and statements that outlive their transaction', async () => {
    await withNotes(dialect, async database => {
      await expect(database.atomic(async () => database.atomic(async () => 1))).rejects.toThrow(
        DatabaseUsageError,
      );

      const { held: committed, release } = hold();
      let escaped: Promise<unknown> = Promise.resolve();

      // Work started inside the transaction but not awaited resumes after the commit.
      await database.atomic(async () => {
        escaped = committed.then(() =>
          database.prepare('INSERT INTO notes(body) VALUES(?)').run('늦음'),
        );
      });
      release();
      await expect(escaped).rejects.toThrow(DatabaseUsageError);
      expect(await noteCount(database)).toBe(0);
    });
  });
});

describe.runIf(testDialects.includes('postgres'))('postgres database', () => {
  it('excludes a writer on another connection until the transaction commits', async () => {
    const ledger = await createPostgresTestLedger(),
      first = await openPostgresTestDatabase(ledger),
      second = await openPostgresTestDatabase(ledger);

    try {
      await first.exec(notesTable.postgres);
      const { held, release } = hold();
      const order: string[] = [];
      let locked = () => {};
      const holding = new Promise<void>(resolve => {
        locked = resolve;
      });

      const transaction = first.atomic(async () => {
        await first.prepare('INSERT INTO notes(body) VALUES(?)').run('먼저');
        locked();
        await held;
        order.push('first commits');
      });
      await holding;
      const competing = second.atomic(async () => {
        order.push('second starts');
        await second.prepare('INSERT INTO notes(body) VALUES(?)').run('나중');
      });

      await new Promise(resolve => setTimeout(resolve, 200));
      release();
      await Promise.all([transaction, competing]);
      expect(order).toEqual(['first commits', 'second starts']);
    } finally {
      await first.close();
      await second.close();
    }
  });

  it('rejects work whose connection dies mid-transaction and keeps serving', async () => {
    const ledger = await createPostgresTestLedger(),
      database = await openPostgresTestDatabase(ledger);
    const admin = new pg.Client({ connectionString: ledger.connectionString });
    await admin.connect();

    try {
      await database.exec(notesTable.postgres);
      const work = database.atomic(async () => {
        await database.prepare('INSERT INTO notes(body) VALUES(?)').run('끊김');
        const backend = await database.prepare('SELECT pg_backend_pid() AS pid').get();
        await admin.query('SELECT pg_terminate_backend($1)', [backend?.pid]);
        await database.prepare('SELECT 1').get();
      });

      await expect(work).rejects.toThrow();
      await database.atomic(async () => {
        await database.prepare('INSERT INTO notes(body) VALUES(?)').run('다시');
      });
      expect(await noteCount(database)).toBe(1);
    } finally {
      await admin.end();
      await database.close();
    }
  });

  it('lets a waiting writer read what the previous writer committed, whatever the database default isolation', async () => {
    const url = new URL(inject('postgresTestUrl')),
      name = `speely_${randomUUID().replaceAll('-', '')}`;
    const admin = new pg.Client({ connectionString: url.href });
    await admin.connect();
    try {
      await admin.query(
        `CREATE DATABASE ${name} TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'`,
      );
      await admin.query(
        `ALTER DATABASE ${name} SET default_transaction_isolation TO 'repeatable read'`,
      );
    } finally {
      await admin.end();
    }
    url.pathname = `/${name}`;
    const ledger = { connectionString: url.href, schema: 'public' };
    const first = await openPostgresTestDatabase(ledger),
      second = await openPostgresTestDatabase(ledger);

    try {
      await first.exec(notesTable.postgres);
      const { held, release } = hold();
      let locked = () => {};
      const holding = new Promise<void>(resolve => {
        locked = resolve;
      });

      const transaction = first.atomic(async () => {
        await first.prepare('INSERT INTO notes(body) VALUES(?)').run('먼저');
        locked();
        await held;
      });
      await holding;
      const waiting = second.atomic(async () => noteCount(second));

      await new Promise(resolve => setTimeout(resolve, 200));
      release();
      await transaction;
      expect(await waiting).toBe(1);
    } finally {
      await first.close();
      await second.close();
    }
  });

  it('refuses an integer JavaScript cannot read exactly', async () => {
    const database = await openEmptyTestDatabase('postgres');

    try {
      await expect(
        database.prepare('SELECT CAST(? AS BIGINT) AS n').get(9007199254740993n),
      ).rejects.toThrow(DatabaseUsageError);
    } finally {
      await database.close();
    }
  });

  it('refuses a ledger schema that does not exist or is not a plain name', async () => {
    const connectionString = inject('postgresTestUrl');

    await expect(
      openPostgresTestDatabase({ connectionString, schema: 'ledger_missing' }),
    ).rejects.toThrow('does not exist');
    await expect(
      openPostgresTestDatabase({ connectionString, schema: 'public; DROP SCHEMA public' }),
    ).rejects.toThrow(DatabaseUsageError);
  });

  it('refuses a database whose text does not compare byte by byte', async () => {
    const adminUrl = new URL(inject('postgresTestUrl')),
      name = `speely_${randomUUID().replaceAll('-', '')}`;
    const admin = new pg.Client({ connectionString: adminUrl.href });
    await admin.connect();

    try {
      await admin.query(
        `CREATE DATABASE ${name} TEMPLATE template0 ENCODING 'SQL_ASCII' LC_COLLATE 'C' LC_CTYPE 'C'`,
      );
    } finally {
      await admin.end();
    }

    adminUrl.pathname = `/${name}`;
    await expect(
      openPostgresTestDatabase({ connectionString: adminUrl.href, schema: 'public' }),
    ).rejects.toThrow(DatabaseUsageError);
  });
});
