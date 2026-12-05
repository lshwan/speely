import { z } from 'zod';

/** A stored row that no longer matches its schema: a server fault, never the caller's input. */
export class StoredRecordError extends Error {
  constructor(readonly table: string) {
    super(`A stored ${table} row failed validation`);
  }
}

/** Parses a database row; a mismatch is a 500, not the 400 a ZodError from a request maps to. */
export function parseStoredRecord<Schema extends z.ZodType>(
  table: string,
  schema: Schema,
  row: unknown,
): z.output<Schema> {
  const parsed = schema.safeParse(row);
  if (!parsed.success) throw new StoredRecordError(table);
  return parsed.data;
}

/** A TEXT column holding JSON, parsed by the schema it was written with. */
export function storedJson<Schema extends z.ZodType>(schema: Schema) {
  return z
    .string()
    .transform((text, context): unknown => {
      try {
        return JSON.parse(text);
      } catch {
        context.addIssue({ code: 'custom', message: 'stored JSON did not parse' });
        return z.NEVER;
      }
    })
    .pipe(schema);
}
