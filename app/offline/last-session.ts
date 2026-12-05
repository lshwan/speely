import { z } from 'zod';
import { createSealedRecordStore, sealedRecordMetadataSchema } from './sealed-records';

export const offlineStartLifetimeMs = 7 * 86400_000;

const lastSessionSchema = z
  .object({
    ownerId: z.uuid(),
    groupId: z.uuid(),
    confirmedAt: z.number().int(),
    offlineStarted: z.boolean(),
  })
  .strict();

/** The account and ledger the server last confirmed on this device, and whether the app has since started offline on them: ids only, never ledger data. */
export type LastSession = z.infer<typeof lastSessionSchema>;

// The record is sealed under a device key, not an account's, so it can be read before anyone signs in.
const deviceSealOwnerId = '6f0b7a52-3c1e-4d8a-9b27-5e4c1f0a8d36';

const recordIdentity = Object.freeze({
  id: 'last-session',
  ownerId: deviceSealOwnerId,
  groupId: 'offline-start',
});

const staleMessage = '다른 창에서 오프라인 시작 정보를 바꿨어요.';

const store = createSealedRecordStore({
  databaseName: 'speely-offline-start',
  recordStoreName: 'sessions',
  metadataSchema: sealedRecordMetadataSchema,
  payloadSchema: lastSessionSchema,
  additionalData: metadata => [
    'speely-offline-start-v1',
    metadata.id,
    metadata.ownerId,
    metadata.groupId,
    metadata.revision,
  ],
  blockedMessage: '다른 창을 닫고 다시 시도하세요.',
  abortedMessage: '오프라인 시작 정보 저장이 취소됐어요.',
});

/** Whether a stored session is young enough to start offline; a clock that went backwards does not qualify. */
export function isLastSessionFresh(
  session: Pick<LastSession, 'confirmedAt'>,
  nowMs: number,
): boolean {
  const ageMs = nowMs - session.confirmedAt;
  return ageMs >= 0 && ageMs <= offlineStartLifetimeMs;
}

function readStored() {
  return store.read(deviceSealOwnerId, recordIdentity.id);
}

export async function rememberLastSession(session: LastSession): Promise<void> {
  const stored = await readStored();
  const current = stored?.metadata ?? { ...recordIdentity, revision: 0 };
  await store.write({ current, payload: session, staleMessage });
}

/** The stored session, expired or not, for a check that settles it now; an unreadable record is erased. */
export async function readLastSession(): Promise<LastSession | undefined> {
  const stored = await readStored();
  if (stored?.type === 'readable') return stored.payload;
  if (stored) await store.remove({ current: stored.metadata, staleMessage });
  return undefined;
}

/** Whether the app may start offline, and on which ids; an expired session is erased but still named once. */
export type OfflineStartAttempt =
  | { type: 'started'; session: LastSession }
  | { type: 'expired'; session: LastSession }
  | { type: 'none' };

/** Marks a fresh session as started offline, so a later run still settles what was recorded during it. */
export async function startOfflineFromLastSession(nowMs: number): Promise<OfflineStartAttempt> {
  const session = await readLastSession();
  if (!session) return { type: 'none' };
  if (!isLastSessionFresh(session, nowMs)) {
    await forgetLastSession();
    return { type: 'expired', session };
  }
  if (session.offlineStarted) return { type: 'started', session };

  const started = { ...session, offlineStarted: true };
  await rememberLastSession(started);
  return { type: 'started', session: started };
}

export async function forgetLastSession(): Promise<void> {
  const stored = await readStored();
  if (stored) await store.remove({ current: stored.metadata, staleMessage });
}

/** Erases the stored session when it names this account, or cannot be read to tell. */
export async function forgetLastSessionOf(ownerId: string): Promise<void> {
  const stored = await readStored();
  if (!stored) return;
  if (stored.type === 'readable' && stored.payload.ownerId !== ownerId) return;

  await store.remove({ current: stored.metadata, staleMessage });
}
