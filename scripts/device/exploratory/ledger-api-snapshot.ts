import { z } from 'zod';
import { transactionInputSchema } from '../../../domain/contracts';
import {
  readJson,
  StagingApiError,
  type StagingSession,
} from '../../operations/staging/staging-api';
import type { LedgerSnapshot } from './ledger-invariants';

/** One account the harness reads the ledger through: its id and its own signed-in session. */
export type LedgerView = { userId: string; session: StagingSession };

/** What the API shows of every ledger the views can reach, and the views it refused (signed out or deleted). */
export type ApiLedgerReading = { snapshot: LedgerSnapshot; endedViews: ReadonlyArray<string> };

const signedOutStatuses: ReadonlySet<number> = new Set([401]);

// A ledger listed a moment ago can be left or deleted before its rows are read.
const goneStatuses: ReadonlySet<number> = new Set([403, 404]);

const summarySchema = z.looseObject({
  groups: z.array(z.looseObject({ id: z.string(), ownerId: z.string() })),
});

const membersSchema = z.array(z.looseObject({ id: z.string() }));

const apiTransactionsSchema = z.array(
  z.looseObject({
    id: z.string(),
    ownerId: z.string(),
    groupId: z.string(),
    clientId: z.string(),
    createdAt: z.string(),
  }),
);

const savedFieldNames: ReadonlySet<string> = new Set(Object.keys(transactionInputSchema.shape));

/** The fields the app saved, as the stored payload holds them; the ids and times the API adds are left out. */
function savedPayload(row: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(row).filter(([name]) => savedFieldNames.has(name))),
  );
}

function hasStatus(error: unknown, statuses: ReadonlySet<number>): boolean {
  return (
    error instanceof StagingApiError && error.status !== undefined && statuses.has(error.status)
  );
}

/** The ledgers the account belongs to; undefined once its session is refused. */
async function readLedgerList(
  session: StagingSession,
): Promise<z.infer<typeof summarySchema>['groups'] | undefined> {
  try {
    return summarySchema.parse(await readJson(session, '/api/me')).groups;
  } catch (error) {
    if (hasStatus(error, signedOutStatuses)) return undefined;
    throw error;
  }
}

type LedgerRows = Pick<LedgerSnapshot, 'members' | 'transactions'>;

async function readLedger(
  session: StagingSession,
  groupId: string,
): Promise<LedgerRows | undefined> {
  try {
    const members = membersSchema.parse(await readJson(session, `/api/groups/${groupId}/members`));
    const rows = apiTransactionsSchema.parse(
      await readJson(session, `/api/groups/${groupId}/transactions`),
    );
    return {
      members: members.map(member => ({ groupId, userId: member.id })),
      transactions: rows.map(row => ({
        id: row.id,
        groupId: row.groupId,
        ownerId: row.ownerId,
        clientId: row.clientId,
        createdAt: row.createdAt,
        payload: savedPayload(row),
      })),
    };
  } catch (error) {
    if (hasStatus(error, goneStatuses)) return undefined;
    throw error;
  }
}

/**
 * Every ledger the views can reach, read through the API as the app reads it. The accounts are the ledgers'
 * current members, so a transaction counts as vanished only while its owner is still a member of its ledger.
 */
export async function readApiLedgerSnapshot(
  views: ReadonlyArray<LedgerView>,
): Promise<ApiLedgerReading> {
  const groups = new Map<string, { id: string; ownerId: string }>();
  const ledgers = new Map<string, LedgerRows>();
  const endedViews: string[] = [];
  for (const view of views) {
    const ledgerList = await readLedgerList(view.session);
    if (ledgerList === undefined) {
      endedViews.push(view.userId);
      continue;
    }
    for (const group of ledgerList) {
      if (ledgers.has(group.id)) continue;
      const rows = await readLedger(view.session, group.id);
      if (rows === undefined) continue;
      groups.set(group.id, { id: group.id, ownerId: group.ownerId });
      ledgers.set(group.id, rows);
    }
  }
  const members = [...ledgers.values()].flatMap(rows => rows.members);
  return {
    snapshot: {
      userIds: [...new Set(members.map(member => member.userId))],
      groups: [...groups.values()],
      members,
      transactions: [...ledgers.values()].flatMap(rows => rows.transactions),
      aliases: [],
    },
    endedViews,
  };
}
