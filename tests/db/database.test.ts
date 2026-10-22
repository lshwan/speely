import { describe, expect, it } from 'vitest';
import { DatabaseUsageError, type Database } from '../../db/database';
import { openSqliteDatabase } from '../../db/sqlite-database';

const adapters: ReadonlyArray<{ name: string; open: () => Promise<Database> }> = [
  { name: 'sqlite', open: async () => openSqliteDatabase(':memory:') },
];

async function withNotes(
  open: () => Promise<Database>,
  test: (database: Database) => Promise<void>,
) {
  const database = await open();

  try {
    await database.exec('CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT NOT NULL)');
    await test(database);
  } finally {
    await database.close();
  }
}

const noteCount = async (database: Database) =>
  Number((await database.prepare('SELECT COUNT(*) AS n FROM notes').get())?.n);

describe.each(adapters)('$name database', ({ open }) => {
  it('reports the rows a statement changed', async () => {
    await withNotes(open, async database => {
      await database.prepare('INSERT INTO notes(body) VALUES(?),(?)').run('첫째', '둘째');
      expect(await database.prepare('UPDATE notes SET body=?').run('바뀜')).toEqual({ changes: 2 });
      expect(await database.prepare('SELECT body FROM notes WHERE id=?').get(99)).toBeUndefined();
    });
  });

  it('rolls back every statement of failed work and rethrows its error', async () => {
    await withNotes(open, async database => {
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

  it('keeps a statement from outside the transaction waiting until it commits', async () => {
    await withNotes(open, async database => {
      let release = () => {};
      const held = new Promise<void>(resolve => {
        release = resolve;
      });
      const transaction = database.atomic(async () => {
        await database.prepare('INSERT INTO notes(body) VALUES(?)').run('트랜잭션 안');
        await held;
        await database.prepare('INSERT INTO notes(body) VALUES(?)').run('트랜잭션 끝');
      });
      const outside = noteCount(database);

      release();
      await transaction;
      expect(await outside).toBe(2);
    });
  });

  it('runs concurrent transactions one after another in the order they started', async () => {
    await withNotes(open, async database => {
      const order: string[] = [];
      const record = (label: string) =>
        database.atomic(async () => {
          order.push(`${label} start`);
          await database.prepare('INSERT INTO notes(body) VALUES(?)').run(label);
          order.push(`${label} end`);
        });

      await Promise.all([record('first'), record('second')]);
      expect(order).toEqual(['first start', 'first end', 'second start', 'second end']);
    });
  });

  it('refuses nested transactions and statements that outlive their transaction', async () => {
    await withNotes(open, async database => {
      await expect(database.atomic(async () => database.atomic(async () => 1))).rejects.toThrow(
        DatabaseUsageError,
      );

      let release = () => {};
      const committed = new Promise<void>(resolve => {
        release = resolve;
      });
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
