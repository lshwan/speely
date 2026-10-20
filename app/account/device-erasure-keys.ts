import { z } from 'zod';

const schema = z
  .object({ ownerId: z.uuid(), receiptToken: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();

const prefix = 'speely-device-erasure:';

type DeviceErasureKey = z.infer<typeof schema>;

export function deviceErasureKeys(): DeviceErasureKey[] {
  const result: DeviceErasureKey[] = [];

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;

    try {
      const value = schema.parse(JSON.parse(localStorage.getItem(key)!));
      if (key === prefix + value.receiptToken) result.push(value);
    } catch {
      /* Malformed metadata is never deletion evidence. */
    }
  }

  return result.sort((a, b) => a.receiptToken.localeCompare(b.receiptToken));
}

export function prepareDeviceErasureKey(ownerId: string): DeviceErasureKey {
  z.uuid().parse(ownerId);

  const existing = deviceErasureKeys().find(row => row.ownerId === ownerId);
  if (existing) return existing;

  const receiptToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  const value = { ownerId, receiptToken };

  // Persist before registration so an uncertain response can retry the same key.
  localStorage.setItem(prefix + receiptToken, JSON.stringify(value));
  return value;
}

export function forgetDeviceErasureKeys(ownerId: string) {
  for (const key of deviceErasureKeys())
    if (key.ownerId === ownerId) localStorage.removeItem(prefix + key.receiptToken);
}
