import { z } from 'zod';

const attemptSchema = z
  .object({ ownerId: z.uuid(), receiptToken: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();

const prefix = 'speely-deletion-attempt:';

export type DeletionAttempt = z.infer<typeof attemptSchema>;

export function deletionAttempts(): DeletionAttempt[] {
  const attempts: DeletionAttempt[] = [];

  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith(prefix)) continue;

    try {
      const value = attemptSchema.parse(JSON.parse(localStorage.getItem(key)!));
      if (key === prefix + value.receiptToken) attempts.push(value);
    } catch {
      /* Do not interpret malformed records as authority to erase data. */
    }
  }

  return attempts;
}

export function prepareDeletionAttempt(ownerId: string): DeletionAttempt {
  z.uuid().parse(ownerId);

  const existing = deletionAttempts().find(row => row.ownerId === ownerId);
  if (existing) return existing;

  const receiptToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  const attempt = { ownerId, receiptToken };

  // Persist before sending; a storage failure must prevent the delete request.
  localStorage.setItem(prefix + receiptToken, JSON.stringify(attempt));
  return attempt;
}

export function forgetDeletionAttempts(ownerId: string) {
  for (const row of deletionAttempts())
    if (row.ownerId === ownerId) localStorage.removeItem(prefix + row.receiptToken);
}
