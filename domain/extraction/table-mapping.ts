import { z } from 'zod';

export const tableMappingSchema = z
  .object({
    merchantColumn: z.number().int().min(0).max(64),
    amountColumn: z.number().int().min(0).max(64),
    dateColumn: z.number().int().min(0).max(64),
  })
  .strict();

export type TableMapping = z.infer<typeof tableMappingSchema>;

export function validateTableMapping(value: unknown, headers: readonly unknown[]) {
  const mapping = tableMappingSchema.parse(value),
    selected = Object.values(mapping).filter(index => index !== 0);

  if (
    selected.some(
      index =>
        index > headers.length ||
        typeof headers[index - 1] !== 'string' ||
        !String(headers[index - 1]).trim(),
    )
  )
    throw new Error('Mapping references a missing header');

  if (new Set(selected).size !== selected.length) throw new Error('Mapping reuses a source column');
  const label = (value: unknown) =>
    typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';

  if (
    selected.some(
      index => headers.filter(header => label(header) === label(headers[index - 1])).length !== 1,
    )
  )
    throw new Error('Mapping selects an ambiguous repeated header');

  if (!mapping.merchantColumn || !mapping.amountColumn) return null;
  return mapping;
}
