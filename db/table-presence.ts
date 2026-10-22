import { unsupportedDialect, type Database } from './database';

export async function hasTable(database: Database, name: string): Promise<boolean> {
  switch (database.dialect) {
    case 'sqlite':
      return (
        (await database
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
          .get(name)) !== undefined
      );
    case 'postgres':
      return (
        (await database
          .prepare(
            'SELECT 1 FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=?',
          )
          .get(name)) !== undefined
      );
    default:
      return unsupportedDialect(database.dialect);
  }
}
