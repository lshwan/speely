import { randomBytes, randomUUID } from 'node:crypto';
import type { Database } from '../../db/database';
import { dashboardSchema, type CreatedInvite, type PendingInvite } from '../../domain/contracts';
import type { Store } from '../store';
import { ApiError } from '../api-errors';
import { hash } from '../hashing';
import type { InviteRefusalReason } from '../telemetry/log-records';
import {
  filtersMember,
  namesMemberAsPerson,
  withoutMemberAsPerson,
  withoutMemberFilters,
} from '../../domain/departed-member';
import { othersDashboardsMentioning, replaceDashboardPayload } from '../diary/dashboards';
import { othersTransactionsMentioning, replaceTransactionPayload } from '../ledger/transactions';
import {
  cancelCreatorInvite,
  cancelCreatorInviteByTokenHash,
  findInviteByTokenHash,
  insertInvite,
  markInviteUsed,
  pendingCreatorInvites,
  type StoredInvite,
} from './invites';
import { addLedgerMember, isLedgerMember } from './memberships';

type DepartureScope = { type: 'group'; groupId: string } | { type: 'everyGroup' };

/** Clears a departing member from the remaining members' records; run it inside the departure's Store.atomic. */
export async function clearDepartedMemberReferences(
  database: Database,
  memberId: string,
  scope: DepartureScope,
): Promise<void> {
  const groupId = scopedGroupId(scope);

  // Matching on parsed JSON in code: Postgres refuses to parse payloads holding \u0000 or lone surrogates.
  for (const transaction of await othersTransactionsMentioning(database, memberId, groupId)) {
    if (!namesMemberAsPerson(transaction.payload, memberId)) continue;
    await replaceTransactionPayload(
      database,
      transaction.id,
      withoutMemberAsPerson(transaction.payload, memberId),
    );
  }

  for (const dashboard of await othersDashboardsMentioning(database, memberId, groupId)) {
    const document = dashboardSchema.parse(JSON.parse(dashboard.payload));
    if (!filtersMember(document, memberId)) continue;
    await replaceDashboardPayload(
      database,
      dashboard.id,
      JSON.stringify(withoutMemberFilters(document, memberId)),
    );
  }
}

function scopedGroupId(scope: DepartureScope): string | null {
  switch (scope.type) {
    case 'group':
      return scope.groupId;
    case 'everyGroup':
      return null;
    default:
      return scope satisfies never;
  }
}

const inviteLifetimeMs = 24 * 60 * 60 * 1000;

const inviteTokenBytes = 24;

const inviteRefusals: Readonly<
  Record<InviteRefusalReason, { statusCode: number; message: string }>
> = Object.freeze({
  unknown: { statusCode: 400, message: '없는 초대 코드예요.' },
  used: { statusCode: 400, message: '이미 사용된 초대 코드예요.' },
  cancelled: { statusCode: 400, message: '취소된 초대 코드예요.' },
  expired: { statusCode: 400, message: '만료된 초대 코드예요.' },
  own_invite: { statusCode: 409, message: '내가 만든 초대 코드예요.' },
  already_member: { statusCode: 409, message: '이미 함께 쓰는 가계부예요.' },
});

/** A join the invite does not allow; the reason is a fixed class, safe to log. */
export class InviteRefusedError extends ApiError {
  constructor(readonly reason: InviteRefusalReason) {
    super(inviteRefusals[reason].statusCode, inviteRefusals[reason].message);
  }
}

type JoinAttempt = {
  invite: StoredInvite | undefined;
  joinerId: string;
  now: number;
  creatorIsMember: boolean;
  joinerIsMember: boolean;
};

/** Why the invite cannot admit the joiner, or undefined when it can. */
function inviteRefusalReason(attempt: JoinAttempt): InviteRefusalReason | undefined {
  const { invite } = attempt;
  if (!invite) return 'unknown';
  if (invite.used) return 'used';
  if (invite.cancelled || !attempt.creatorIsMember) return 'cancelled';
  if (invite.expiresAt <= attempt.now) return 'expired';
  if (invite.creatorId === attempt.joinerId) return 'own_invite';
  if (attempt.joinerIsMember) return 'already_member';
  return undefined;
}

export function createInvite(
  store: Store,
  accountId: string,
  ledgerId: string,
): Promise<CreatedInvite> {
  return store.atomic(async () => {
    await store.member(accountId, ledgerId);
    const token = randomBytes(inviteTokenBytes).toString('base64url');
    const invite = { id: randomUUID(), expiresAt: Date.now() + inviteLifetimeMs };
    await insertInvite(store.db, {
      ...invite,
      tokenHash: hash(token),
      ledgerId,
      creatorId: accountId,
    });
    return { ...invite, token };
  });
}

export async function listPendingInvites(
  store: Store,
  accountId: string,
  ledgerId: string,
): Promise<PendingInvite[]> {
  await store.member(accountId, ledgerId);
  return pendingCreatorInvites(store.db, {
    creatorId: accountId,
    ledgerId,
    now: Date.now(),
  });
}

/** Apps from before invite ids still cancel the code they show; newer ones cancel by id. */
export type InviteToCancel = { type: 'id'; inviteId: string } | { type: 'code'; token: string };

/** Only the invite's creator, still a member, may cancel it; cancelling again succeeds. */
export function cancelInvite(
  store: Store,
  key: { accountId: string; ledgerId: string; invite: InviteToCancel },
): Promise<void> {
  return store.atomic(async () => {
    await store.member(key.accountId, key.ledgerId);
    const scope = { ledgerId: key.ledgerId, creatorId: key.accountId };
    if (!(await cancelCreatorInviteOf(store.db, scope, key.invite)))
      throw new ApiError(404, '초대 코드를 찾을 수 없습니다.');
  });
}

function cancelCreatorInviteOf(
  database: Database,
  scope: { ledgerId: string; creatorId: string },
  invite: InviteToCancel,
): Promise<boolean> {
  switch (invite.type) {
    case 'id':
      return cancelCreatorInvite(database, { ...scope, inviteId: invite.inviteId });
    case 'code':
      return cancelCreatorInviteByTokenHash(database, { ...scope, tokenHash: hash(invite.token) });
    default:
      return invite satisfies never;
  }
}

export function joinLedger(
  store: Store,
  accountId: string,
  token: string,
): Promise<{ groupId: string }> {
  return store.atomic(async () => {
    const invite = await findInviteByTokenHash(store.db, hash(token));
    const reason = inviteRefusalReason({
      invite,
      joinerId: accountId,
      now: Date.now(),
      creatorIsMember:
        invite !== undefined &&
        (await isLedgerMember(store.db, {
          accountId: invite.creatorId,
          ledgerId: invite.ledgerId,
        })),
      joinerIsMember:
        invite !== undefined &&
        (await isLedgerMember(store.db, { accountId, ledgerId: invite.ledgerId })),
    });
    if (reason || !invite) throw new InviteRefusedError(reason ?? 'unknown');
    await addLedgerMember(store.db, { accountId, ledgerId: invite.ledgerId });
    await markInviteUsed(store.db, invite.id);
    return { groupId: invite.ledgerId };
  });
}
