import { randomBytes, randomUUID } from 'node:crypto';
import type { Database } from '../../db/database';
import {
  dashboardSchema,
  groupCategoryInputSchema,
  groupCategoryUpdateSchema,
  type CreatedInvite,
  type GroupCategory,
  type GroupSummary,
  type Member,
  type PendingInvite,
} from '../../domain/contracts';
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
import { findAccountProfile } from '../auth/credentials';
import {
  cancelCreatorInvite,
  cancelCreatorInvites,
  cancelCreatorInviteByTokenHash,
  findInviteByTokenHash,
  insertInvite,
  markInviteUsed,
  pendingCreatorInvites,
  type StoredInvite,
} from './invites';
import {
  addLedgerMember,
  isLedgerMember,
  ledgerMemberIds,
  removeLedgerMember,
} from './memberships';
import { insertLedger, memberLedgers, ownerOfMemberLedger } from './ledgers';
import {
  groupCategoryIdNamed,
  insertGroupCategory,
  isNameTakenByOtherCategory,
  ledgerGroupCategories,
  updateGroupCategoryRow,
} from './group-categories';
import { deleteMemberDashboards } from '../diary/dashboards';

type LedgerScope = { accountId: string; ledgerId: string };

type GroupCategoryKey = LedgerScope & { categoryId: string };

const groupCategoryLimit = 40;

/** Answers 404 to an account outside the ledger, so a ledger's existence never leaks. */
export async function requireLedgerMember(
  store: Store,
  accountId: string,
  ledgerId: string,
): Promise<void> {
  if (!(await isLedgerMember(store.db, { accountId, ledgerId })))
    throw new ApiError(404, '가계부를 찾을 수 없습니다.');
}

export function listLedgers(store: Store, accountId: string): Promise<GroupSummary[]> {
  return memberLedgers(store.db, accountId);
}

/** Inserts the ledger with its owner as the first member; run it inside the caller's Store.atomic. */
export async function insertOwnedLedger(
  store: Store,
  ownerId: string,
  name: string,
): Promise<GroupSummary> {
  const ledger = { id: randomUUID(), name, ownerId };
  await insertLedger(store.db, ledger);
  await addLedgerMember(store.db, { accountId: ownerId, ledgerId: ledger.id });
  return ledger;
}

export function addLedger(store: Store, ownerId: string, name: string): Promise<GroupSummary> {
  return store.atomic(() => insertOwnedLedger(store, ownerId, name));
}

export async function listLedgerMembers(
  store: Store,
  accountId: string,
  ledgerId: string,
): Promise<Member[]> {
  await requireLedgerMember(store, accountId, ledgerId);
  const members: Member[] = [];

  for (const memberId of await ledgerMemberIds(store.db, ledgerId)) {
    const profile = await findAccountProfile(store.db, memberId);
    if (profile) members.push(profile);
  }
  return members;
}

export async function listGroupCategories(
  store: Store,
  accountId: string,
  ledgerId: string,
): Promise<GroupCategory[]> {
  await requireLedgerMember(store, accountId, ledgerId);
  return ledgerGroupCategories(store.db, ledgerId);
}

/** Archived categories included: past transactions and filters still name them. */
export async function findGroupCategory(
  store: Store,
  key: GroupCategoryKey,
): Promise<GroupCategory> {
  const category = (await listGroupCategories(store, key.accountId, key.ledgerId)).find(
    row => row.id === key.categoryId,
  );
  if (!category) throw new ApiError(404, '가계부 카테고리를 찾을 수 없습니다.');
  return category;
}

/** For a new choice: an archived category is refused. */
export async function findActiveGroupCategory(
  store: Store,
  key: GroupCategoryKey,
): Promise<GroupCategory> {
  const category = await findGroupCategory(store, key);
  if (category.archived)
    throw new ApiError(400, '보관된 카테고리 대신 사용 중인 카테고리를 선택하세요.');
  return category;
}

function categoryNameKey(name: string): string {
  return name.toLocaleLowerCase('ko-KR');
}

/** Adding the same name and base category again returns the existing one. */
export async function addGroupCategory(
  store: Store,
  scope: LedgerScope,
  raw: unknown,
): Promise<GroupCategory> {
  await requireLedgerMember(store, scope.accountId, scope.ledgerId);
  const input = groupCategoryInputSchema.parse(raw);
  const nameKey = categoryNameKey(input.name);

  return store.atomic(async () => {
    const existingId = await groupCategoryIdNamed(store.db, { ledgerId: scope.ledgerId, nameKey });

    if (existingId) {
      const current = await findGroupCategory(store, { ...scope, categoryId: existingId });
      if (current.baseCategory !== input.baseCategory || current.archived)
        throw new ApiError(409, '같은 이름의 카테고리가 있어요. 기존 카테고리를 확인하세요.');
      return current;
    }

    if (
      (await listGroupCategories(store, scope.accountId, scope.ledgerId)).length >=
      groupCategoryLimit
    )
      throw new ApiError(400, '가계부 카테고리는 보관한 것을 포함해 40개까지 만들 수 있어요.');

    const id = randomUUID();
    await insertGroupCategory(store.db, { ...input, id, ledgerId: scope.ledgerId, nameKey });
    return { id, ...input, archived: false, revision: 1 };
  });
}

/** A replay of the update just applied returns the category instead of a conflict. */
export async function updateGroupCategory(
  store: Store,
  key: GroupCategoryKey,
  raw: unknown,
): Promise<GroupCategory> {
  await requireLedgerMember(store, key.accountId, key.ledgerId);
  const input = groupCategoryUpdateSchema.parse(raw);

  return store.atomic(async () => {
    const current = await findGroupCategory(store, key);
    if (
      current.revision === input.revision + 1 &&
      current.name === input.name &&
      current.archived === input.archived
    )
      return current;
    if (current.revision !== input.revision)
      throw new ApiError(409, '카테고리가 다른 기기에서 변경되었습니다. 새로고침하세요.');
    const nameKey = categoryNameKey(input.name);

    if (
      await isNameTakenByOtherCategory(store.db, {
        ledgerId: key.ledgerId,
        nameKey,
        categoryId: key.categoryId,
      })
    )
      throw new ApiError(409, '같은 이름의 카테고리가 있어요.');

    await updateGroupCategoryRow(store.db, {
      id: key.categoryId,
      ledgerId: key.ledgerId,
      name: input.name,
      nameKey,
      archived: input.archived,
    });
    return {
      ...current,
      name: input.name,
      archived: input.archived,
      revision: current.revision + 1,
    };
  });
}

/** The owner cannot leave; a member's invites and personal dashboards go, and others' records forget them. */
export function leaveLedger(store: Store, accountId: string, ledgerId: string): Promise<void> {
  return store.atomic(async () => {
    const ownerId = await ownerOfMemberLedger(store.db, { accountId, ledgerId });
    if (ownerId === undefined) throw new ApiError(404, '가계부를 찾을 수 없습니다.');
    if (ownerId === accountId) throw new ApiError(409, '가계부 소유자는 탈퇴할 수 없습니다.');

    await removeLedgerMember(store.db, { accountId, ledgerId });
    await cancelCreatorInvites(store.db, { creatorId: accountId, ledgerId });
    await deleteMemberDashboards(store.db, { accountId, ledgerId });
    await clearDepartedMemberReferences(store.db, accountId, { type: 'group', groupId: ledgerId });
  });
}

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
    await requireLedgerMember(store, accountId, ledgerId);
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
  await requireLedgerMember(store, accountId, ledgerId);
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
    await requireLedgerMember(store, key.accountId, key.ledgerId);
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
