import { categorySchema, type ConsentState, type Transaction } from '../../domain/contracts';
import { patternConsentVersion } from '../../domain/account-contracts';
import type { Store } from '../store';
import { queuePrivacyLogEntry } from '../backup/privacy-log';
import { allAccountIds, findAccountByEmail } from '../auth/credentials';
import { ApiError } from '../api-errors';
import { MailTasks } from '../mail/mail-tasks';
import type { RecoveryRequestOutcome } from '../telemetry/log-records';
import { EmailVerification } from './email-verification';
import { deletePasswordResetGrant, PasswordResetGrants } from './password-reset-grants';
import {
  createRecoveryMailCooldownTable,
  findRecoveryMailCooldownEnd,
  saveRecoveryMailCooldownEnd,
} from './recovery-mail-cooldowns';
import { ledgerMemberIds } from '../groups/memberships';
import { hasCategoryConsent, insertCategoryConsent } from './category-consents';
import {
  findPatternConsent,
  recordPatternConsent,
  storedPatternConsents,
} from './pattern-consents';
import {
  consentingCohortCounts,
  deleteAccountContributions,
  deleteTransactionContribution,
  insertPatternContribution,
} from './pattern-contributions';

type PatternCategory = Transaction['category'];

type PatternQuery = { ledgerId: string; amountBand: number; hourBand: number };

type Donor = { category: PatternCategory; count: number; tie: boolean };

const minimumCohortVotes = 10;

const minimumWinnerShare = 0.8;

const amountBandWon = 10000;

const hourBandHours = 4;

/** Contributions and suggestions must band a purchase the same way, or no suggestion ever matches. */
export function amountBandOf(amountWon: number): number {
  return Math.floor(amountWon / amountBandWon);
}

export function hourBandOf(time: string): number {
  return Math.floor(Number(time.slice(0, 2)) / hourBandHours);
}

/** Records the account's categorization agreement once; a repeat changes nothing. */
export function agreeToCategories(
  store: Store,
  accountId: string,
): Promise<'recorded' | 'already-agreed'> {
  return store.atomic(async () => {
    if (await hasCategoryConsent(store.db, accountId)) return 'already-agreed';
    await insertCategoryConsent(store.db, accountId);
    return 'recorded';
  });
}

export async function readPatternConsent(store: Store, accountId: string): Promise<ConsentState> {
  const stored = await findPatternConsent(store.db, accountId);
  return {
    enabled: stored?.enabled ?? false,
    version: patternConsentVersion,
    updatedAt: stored?.updatedAt ?? null,
  };
}

/** Every account's consent, including accounts that never set one. */
export async function patternConsentsByAccount(store: Store): Promise<Map<string, ConsentState>> {
  const stored = new Map(
    (await storedPatternConsents(store.db)).map(consent => [consent.accountId, consent]),
  );
  return new Map(
    (await allAccountIds(store.db)).map(accountId => [
      accountId,
      {
        enabled: stored.get(accountId)?.enabled ?? false,
        version: patternConsentVersion,
        updatedAt: stored.get(accountId)?.updatedAt ?? null,
      },
    ]),
  );
}

/** Withdrawal deletes the account's contributions and is logged for restores; consent never backfills. */
export function setPatternConsent(
  store: Store,
  accountId: string,
  enabled: boolean,
): Promise<ConsentState> {
  return store.atomic(async () => {
    const at = new Date().toISOString();
    const wasEnabled = (await readPatternConsent(store, accountId)).enabled;
    await recordPatternConsent(store.db, { accountId, enabled, at });
    if (!enabled) await deleteAccountContributions(store.db, accountId);
    if (!enabled && wasEnabled)
      await queuePrivacyLogEntry(store.db, { type: 'consentWithdrawal', userId: accountId, at });
    return readPatternConsent(store, accountId);
  });
}

/** The category independent consenting accounts outside this ledger chose for a similar purchase. */
export async function suggestPatternCategory(
  store: Store,
  query: PatternQuery,
): Promise<Transaction['patternSuggestion']> {
  const ledgerMembers = new Set(await ledgerMemberIds(store.db, query.ledgerId));
  const donors = new Map<string, Donor>();

  for (const row of await consentingCohortCounts(store.db, query)) {
    const parsed = categorySchema.safeParse(row.category);
    if (ledgerMembers.has(row.accountId) || !parsed.success) continue;
    const previous = donors.get(row.accountId);

    if (!previous || row.count > previous.count)
      donors.set(row.accountId, { category: parsed.data, count: row.count, tie: false });
    else if (row.count === previous.count) previous.tie = true;
  }

  const votes = new Map<PatternCategory, number>();
  let total = 0;

  for (const donor of donors.values()) {
    if (donor.tie) continue;
    total++;
    votes.set(donor.category, (votes.get(donor.category) ?? 0) + 1);
  }

  const winner = [...votes].sort((left, right) => right[1] - left[1])[0];
  // Suppress small cohorts; one dominant-category vote per independent account.
  // This is a conservative beta heuristic, not a formal anonymity guarantee.
  if (
    !winner ||
    winner[0] === '기타' ||
    winner[1] < minimumCohortVotes ||
    winner[1] / total < minimumWinnerShare
  )
    return undefined;
  return { category: winner[0] };
}

/** Replaces the transaction's contribution: only a consenting owner's confirmed purchase contributes. */
export async function refreshPatternContribution(
  store: Store,
  transaction: Transaction,
): Promise<void> {
  await deleteTransactionContribution(store.db, transaction.id);
  if (
    !(await readPatternConsent(store, transaction.ownerId)).enabled ||
    transaction.classification !== 'confirmed' ||
    transaction.kind !== 'purchase'
  )
    return;

  // Reversible staging is deliberately NOT described as anonymous. No merchant or exact timestamp.
  const bucket = JSON.stringify({
    category: transaction.category,
    amountBand: amountBandOf(transaction.amount),
    hourBand: transaction.time ? hourBandOf(transaction.time) : null,
  });

  await insertPatternContribution(store.db, {
    transactionId: transaction.id,
    accountId: transaction.ownerId,
    bucket,
  });
}

export interface RecoveryMailDelivery {
  sendPasswordReset(
    message: { to: string; token: string; expiresAt: number },
    options: { signal: AbortSignal },
  ): Promise<void>;
}

type RecoveryMail = {
  grants: PasswordResetGrants;
  proof: EmailVerification;
  delivery: RecoveryMailDelivery;
};

type IssuedGrant = { token: string; expiresAt: number };

export type PasswordRecoveryService = Awaited<ReturnType<typeof createPasswordRecoveryService>>;

const recoveryGrantLifetimeMs = 30 * 60_000;

const recoveryMailCooldownMs = 60_000;

async function openRecoveryMail(
  store: Store,
  delivery: RecoveryMailDelivery,
): Promise<RecoveryMail> {
  const grants = await PasswordResetGrants.create(store);
  const proof = await EmailVerification.create(store);
  await createRecoveryMailCooldownTable(store.db);
  return { grants, proof, delivery };
}

/** Password recovery by mailed link; every use case answers 503 until mail delivery is configured. */
export async function createPasswordRecoveryService(store: Store, delivery?: RecoveryMailDelivery) {
  const recoveryMail = delivery ? await openRecoveryMail(store, delivery) : undefined;
  const tasks = new MailTasks();

  function configuredMail(): RecoveryMail {
    if (!recoveryMail) throw new ApiError(503, '계정 복구 메일 발송이 아직 준비되지 않았어요.');
    return recoveryMail;
  }

  async function issueGrantOutsideCooldown(userId: string): Promise<IssuedGrant | 'cooldown'> {
    const { grants, proof } = configuredMail();
    const coolingDown = new Error('Recovery cooldown');
    try {
      return await grants.issue(userId, Date.now() + recoveryGrantLifetimeMs, async () => {
        const now = Date.now();
        const cooldownEnd = await findRecoveryMailCooldownEnd(store.db, userId);
        if (cooldownEnd !== undefined && cooldownEnd > now) throw coolingDown;
        if (!(await proof.isVerified(userId))) return false;
        await saveRecoveryMailCooldownEnd(store.db, userId, now + recoveryMailCooldownMs);
        return true;
      });
    } catch (error) {
      if (error !== coolingDown) throw error;
      return 'cooldown';
    }
  }

  async function queueRecoveryMail(
    recipient: { email: string; userId: string },
    grant: IssuedGrant,
  ): Promise<RecoveryRequestOutcome> {
    const { delivery } = configuredMail();
    const retireGrant = () =>
      deletePasswordResetGrant(store.db, { token: grant.token, userId: recipient.userId });
    const started = tasks.start(
      signal =>
        delivery.sendPasswordReset(
          { to: recipient.email, token: grant.token, expiresAt: grant.expiresAt },
          { signal },
        ),
      retireGrant,
    );
    if (started) return 'mail_queued';
    await retireGrant();
    return 'mail_busy';
  }

  /** The outcome is for logs only: callers answer every outcome identically. */
  async function requestRecovery(email: string): Promise<RecoveryRequestOutcome> {
    const { proof } = configuredMail();
    const account = await findAccountByEmail(store.db, email);
    if (!account || !(await proof.isVerified(account.id))) return 'not_eligible';
    if (!tasks.available) return 'mail_busy';
    const grant = await issueGrantOutsideCooldown(account.id);
    if (grant === 'cooldown') return 'cooldown';
    return queueRecoveryMail({ email, userId: account.id }, grant);
  }

  return {
    assertConfigured(): void {
      configuredMail();
    },
    requestRecovery,
    resetPassword: (token: string, newPassword: string) =>
      configuredMail().grants.resetPassword(token, newPassword),
    close: () => tasks.close(),
  };
}
