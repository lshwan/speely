import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { runCreatedErasureKeys, type StoredEntry } from '../device/helpers/phone-erasure-keys';

const ownersOwnId = '00000000-0000-4000-8000-000000000001';
const liveRunAccountId = '00000000-0000-4000-8000-000000000002';
const deletedRunAccountId = '00000000-0000-4000-8000-000000000003';

function receiptToken(fill: string): string {
  return fill.repeat(64);
}

function savedKey(ownerId: string, token: string): StoredEntry {
  return {
    storageKey: `speely-device-erasure:${token}`,
    stored: JSON.stringify({ ownerId, receiptToken: token }),
  };
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

describe('runCreatedErasureKeys', () => {
  const ownersKey = savedKey(ownersOwnId, receiptToken('a'));
  const liveAccountsKey = savedKey(liveRunAccountId, receiptToken('b'));
  // A deleted account is gone from the run's users; its server kept the key's hash as a receipt.
  const deletedAccountsKey = savedKey(deletedRunAccountId, receiptToken('c'));
  const run = {
    accountIds: new Set([liveRunAccountId]),
    tokenHashes: new Set([sha256(receiptToken('c'))]),
  };

  it("picks the run's accounts' keys, live or deleted, and leaves the owner's own key", () => {
    expect(runCreatedErasureKeys([ownersKey, liveAccountsKey, deletedAccountsKey], run)).toEqual([
      liveAccountsKey.storageKey,
      deletedAccountsKey.storageKey,
    ]);
  });

  it('leaves entries it cannot read as a saved key, and keys set aside, untouched', () => {
    const entries: StoredEntry[] = [
      { storageKey: `speely-device-erasure:${receiptToken('d')}`, stored: 'not json' },
      { storageKey: `speely-device-erasure:${receiptToken('e')}`, stored: '{"ownerId":1}' },
      {
        ...liveAccountsKey,
        storageKey: `speely-device-suite-set-aside:${liveAccountsKey.storageKey}`,
      },
      { ...liveAccountsKey, storageKey: 'speely-other-setting' },
    ];

    expect(runCreatedErasureKeys(entries, run)).toEqual([]);
  });

  it('removes nothing when the run registered nothing', () => {
    expect(
      runCreatedErasureKeys([ownersKey, liveAccountsKey], {
        accountIds: new Set(),
        tokenHashes: new Set(),
      }),
    ).toEqual([]);
  });
});
