import { z } from 'zod';
import type { Database } from '../../db/database';
import { categorySchema, type GroupCategory } from '../../domain/contracts';
import { parseStoredRecord } from '../stored-records';

const groupCategoryRowSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    baseCategory: categorySchema,
    archived: z.number(),
    revision: z.number().int().positive(),
  })
  .transform((row): GroupCategory => ({ ...row, archived: !!row.archived }));

type NameKey = { ledgerId: string; nameKey: string };

/** Active first, then by name. */
export async function ledgerGroupCategories(
  database: Database,
  ledgerId: string,
): Promise<GroupCategory[]> {
  return (
    await database
      .prepare(
        'SELECT id,name,base_category AS "baseCategory",archived,revision FROM group_categories WHERE group_id=? ORDER BY archived,name',
      )
      .all(ledgerId)
  ).map(row => parseStoredRecord('group_categories', groupCategoryRowSchema, row));
}

export async function groupCategoryIdNamed(
  database: Database,
  key: NameKey,
): Promise<string | undefined> {
  const row = await database
    .prepare('SELECT id FROM group_categories WHERE group_id=? AND name_key=?')
    .get(key.ledgerId, key.nameKey);
  return row ? String(row.id) : undefined;
}

export async function isNameTakenByOtherCategory(
  database: Database,
  key: NameKey & { categoryId: string },
): Promise<boolean> {
  const row = await database
    .prepare('SELECT id FROM group_categories WHERE group_id=? AND name_key=? AND id<>?')
    .get(key.ledgerId, key.nameKey, key.categoryId);
  return row !== undefined;
}

export async function insertGroupCategory(
  database: Database,
  category: NameKey & Pick<GroupCategory, 'id' | 'name' | 'baseCategory'>,
): Promise<void> {
  await database
    .prepare('INSERT INTO group_categories VALUES(?,?,?,?,?,0,1)')
    .run(category.id, category.ledgerId, category.name, category.nameKey, category.baseCategory);
}

/** Renames or (un)archives the category and bumps its revision. */
export async function updateGroupCategoryRow(
  database: Database,
  category: NameKey & Pick<GroupCategory, 'id' | 'name' | 'archived'>,
): Promise<void> {
  await database
    .prepare(
      'UPDATE group_categories SET name=?,name_key=?,archived=?,revision=revision+1 WHERE id=? AND group_id=?',
    )
    .run(
      category.name,
      category.nameKey,
      Number(category.archived),
      category.id,
      category.ledgerId,
    );
}

export async function deleteLedgerGroupCategories(
  database: Database,
  ledgerId: string,
): Promise<void> {
  await database.prepare('DELETE FROM group_categories WHERE group_id=?').run(ledgerId);
}
