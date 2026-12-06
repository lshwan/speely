import { type Store } from '../store';
import { ApiError } from '../api-errors';
import { hash } from '../hashing';
import type { DeviceErasureKeyOutcome } from '../telemetry/log-records';

// A receipt can only report completion. It grants no account or ledger access.
// Store neither the capability itself nor any account identity or spending data.
const deletionReceiptLifetime = 7 * 86400_000;

export async function recordDeletionReceipt(store: Store, token: string) {
  await store.db.prepare('DELETE FROM deletion_receipts WHERE expires<=?').run(Date.now());
  await store.db
    .prepare(
      'INSERT INTO deletion_receipts VALUES(?,?) ON CONFLICT(token_hash) DO UPDATE SET expires=CASE WHEN deletion_receipts.expires>excluded.expires THEN deletion_receipts.expires ELSE excluded.expires END',
    )
    .run(hash(token), Date.now() + deletionReceiptLifetime);
}

export async function deletionReceiptCompleted(store: Store, token: string) {
  await store.db.prepare('DELETE FROM deletion_receipts WHERE expires<=?').run(Date.now());
  return !!(await store.db
    .prepare('SELECT 1 FROM deletion_receipts WHERE token_hash=? AND expires>?')
    .get(hash(token), Date.now()));
}

// While the account exists, bind an opaque per-browser capability to its owner.
// Deletion copies only its hash into the existing anonymous completion receipts.
export function registerDeviceErasureKey(
  store: Store,
  userId: string,
  token: string,
  reauthorize: () => Promise<void> = async () => {},
): Promise<{ outcome: DeviceErasureKeyOutcome }> {
  return store.atomic(async () => {
    await reauthorize();
    const tokenHash = hash(token);

    if (await store.db.prepare('SELECT 1 FROM deletion_receipts WHERE token_hash=?').get(tokenHash))
      throw new ApiError(409, '기기 삭제 확인 키를 새로 준비하세요.');

    const existing = await store.db
      .prepare('SELECT user_id FROM device_erasure_keys WHERE token_hash=?')
      .get(tokenHash);

    if (existing) {
      if (existing.user_id !== userId)
        throw new ApiError(409, '기기 삭제 확인 키를 새로 준비하세요.');
      return { outcome: 'already_linked' };
    }

    if (
      Number(
        (
          await store.db
            .prepare('SELECT COUNT(*) AS n FROM device_erasure_keys WHERE user_id=?')
            .get(userId)
        )?.n,
      ) >= 100
    )
      throw new ApiError(429, '이 계정의 기기 삭제 확인 연결 한도에 도달했어요.');

    await store.db.prepare('INSERT INTO device_erasure_keys VALUES(?,?)').run(tokenHash, userId);
    return { outcome: 'linked' };
  });
}

export async function recordDeviceErasureCompletion(store: Store, userId: string) {
  const expires = Date.now() + deletionReceiptLifetime;

  await store.db
    .prepare(
      `INSERT INTO deletion_receipts(token_hash,expires)
  SELECT token_hash,? FROM device_erasure_keys WHERE user_id=?
  ON CONFLICT(token_hash) DO UPDATE SET expires=CASE WHEN deletion_receipts.expires>excluded.expires THEN deletion_receipts.expires ELSE excluded.expires END`,
    )
    .run(expires, userId);
}
