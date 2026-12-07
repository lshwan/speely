import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Store } from '../store';
import { ApiError } from '../api-errors';
import { id } from '../route-params';
import { passwordMatches, passwordInput } from './passwords';
import { requestSessionHash, clearSessionCookie } from '../auth/session-cookie';
import { findActiveSession, hasLiveSession } from '../auth/sessions';
import { findAccountProfile, storedPasswordHash } from '../auth/credentials';
import { accountDeletionImpact } from './account-deletion-impact';
import { deleteAccount } from './account-deletion';
import {
  recordDeletionReceipt,
  deletionReceiptCompleted,
  registerDeviceErasureKey,
} from './deletion-receipts';
import type { AccountSummary } from '../../domain/contracts';
import {
  accountDeletionConfirmation,
  patternConsentChoiceSchema,
  type AccountDeletionImpact,
} from '../../domain/account-contracts';
import { categoryConsentSchema } from '../../domain/jev-category';
import { hasCategoryConsent } from './category-consents';
import {
  agreeToCategories,
  readPatternConsent,
  setPatternConsent,
  type PasswordRecoveryService,
} from './service';
import { addressRateLimit } from '../rate-limit-keys';
import { emailMaxLength } from '../../domain/auth-fields';
import type { PrivacyLogDelivery } from '../backup/privacy-log';
import { logEvent } from '../telemetry/server-logger';
import { listLedgerMembers, listLedgers } from '../groups/service';

export function registerAccountRoutes(
  app: FastifyInstance,
  store: Store,
  privacyLog?: PrivacyLogDelivery,
): void {
  app.get('/api/account/deletion-impact', async req => {
    const impact = await accountDeletionImpact(store, req.userId);
    const ownedGroups = (await listLedgers(store, req.userId)).filter(
      group => group.ownerId === req.userId,
    );
    const groups = [];

    for (const group of ownedGroups)
      groups.push({
        id: group.id,
        name: group.name,
        successors: (await listLedgerMembers(store, req.userId, String(group.id))).filter(
          member => member.id !== req.userId,
        ),
      });
    return { ...impact, groups } satisfies AccountDeletionImpact;
  });

  const deletionToken = z.string().regex(/^[a-f0-9]{64}$/);

  app.post(
    '/api/account/device-erasure-key',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async req => {
      const { ownerId, receiptToken } = z
        .object({ ownerId: id, receiptToken: deletionToken })
        .strict()
        .parse(req.body);
      if (ownerId !== req.userId)
        throw new ApiError(409, '로그인 계정이 바뀌었습니다. 다시 확인하세요.');

      const { outcome } = await registerDeviceErasureKey(
        store,
        req.userId,
        receiptToken,
        async () => {
          if (
            !(await hasLiveSession(store.db, {
              tokenHash: requestSessionHash(req),
              userId: req.userId,
              csrf: String(req.headers['x-csrf-token']),
            }))
          )
            throw new ApiError(401, '로그인이 만료되었습니다. 다시 로그인하세요.');
        },
      );
      logEvent(req.log, {
        event: 'account.device_erasure_key_linked',
        accountId: req.userId,
        outcome,
      });
      return { ok: true };
    },
  );

  app.post(
    '/api/account/deletion-result',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async req => {
      const { receiptToken } = z.object({ receiptToken: deletionToken }).strict().parse(req.body);
      return { completed: await deletionReceiptCompleted(store, receiptToken) };
    },
  );

  app.post(
    '/api/account/delete',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = z
        .object({
          currentPassword: passwordInput,
          confirmation: z.literal(accountDeletionConfirmation),
          successors: z.record(id, id).default({}),
          receiptToken: deletionToken.optional(),
        })
        .strict()
        .parse(req.body);

      const currentHash = await storedPasswordHash(store.db, req.userId);
      if (!currentHash || !(await passwordMatches(body.currentPassword, currentHash)))
        throw new ApiError(400, '현재 비밀번호를 확인하세요.');

      const result = await deleteAccount(
        store,
        req.userId,
        body.successors,
        async () => {
          // Password hashing yields: check the live session and credentials again
          // under the same write lock used by deletion, including other processes.
          if (
            !(await hasLiveSession(store.db, {
              tokenHash: requestSessionHash(req),
              userId: req.userId,
              csrf: String(req.headers['x-csrf-token']),
            }))
          )
            throw new ApiError(401, '로그인이 만료되었습니다. 다시 로그인하세요.');

          if ((await storedPasswordHash(store.db, req.userId)) !== currentHash)
            throw new ApiError(409, '비밀번호가 변경되었습니다. 다시 로그인하세요.');
        },
        async () => {
          if (body.receiptToken) await recordDeletionReceipt(store, body.receiptToken);
        },
      );

      logEvent(req.log, { event: 'account.deleted', accountId: req.userId });
      await privacyLog?.deliver();
      clearSessionCookie(reply);
      return { ok: true, ...result };
    },
  );

  app.get('/api/me', async req =>
    store.atomic(async () => {
      // Middleware may have authenticated before a concurrent logout or deletion.
      // Read the live session and account summary under one database transaction.
      const session = await findActiveSession(store.db, requestSessionHash(req));
      const user = await findAccountProfile(store.db, req.userId);
      if (!session || session.userId !== req.userId || !user)
        throw new ApiError(401, '로그인이 만료되었습니다. 다시 로그인하세요.');
      return {
        user,
        csrf: session.csrf,
        groups: await listLedgers(store, req.userId),
        consent: await readPatternConsent(store, req.userId),
        categoriesAgreed: await hasCategoryConsent(store.db, req.userId),
      } satisfies AccountSummary;
    }),
  );

  app.put('/api/consent', async req => {
    const body = patternConsentChoiceSchema.parse(req.body);
    const consent = await setPatternConsent(store, req.userId, body.enabled);
    logEvent(req.log, {
      event: body.enabled ? 'consent.granted' : 'consent.withdrawn',
      accountId: req.userId,
      consentVersion: body.version,
    });
    await privacyLog?.deliver();
    return consent;
  });

  app.put('/api/consent/categories', async req => {
    const { version } = categoryConsentSchema.parse(req.body);
    const outcome = await agreeToCategories(store, req.userId);
    logEvent(req.log, {
      event: outcome === 'recorded' ? 'consent.granted' : 'consent.already_granted',
      accountId: req.userId,
      consentVersion: version,
    });
    return { categoriesAgreed: true };
  });
}

export const recoveryRequestPath = '/api/auth/recovery/request';

export const recoveryConfirmPath = '/api/auth/recovery/confirm';

const recoveryRequestSchema = z
  .object({
    email: z
      .email()
      .max(emailMaxLength)
      .transform(email => email.toLowerCase()),
  })
  .strict();

const recoveryConfirmSchema = z
  .object({ token: z.string().regex(/^[a-f0-9]{64}$/), newPassword: passwordInput })
  .strict();

export function registerPasswordRecoveryRoutes(
  app: FastifyInstance,
  recovery: PasswordRecoveryService,
): void {
  app.addHook('onClose', () => recovery.close());

  app.post(recoveryRequestPath, { config: { rateLimit: addressRateLimit(3) } }, async request => {
    recovery.assertConfigured();
    const { email } = recoveryRequestSchema.parse(request.body);
    // Absent, unverified and deliverable accounts get one response, or it reveals who is registered.
    const outcome = await recovery.requestRecovery(email);
    logEvent(request.log, { event: 'account.recovery_requested', outcome });
    return {
      ok: true,
      message:
        '인증된 계정이면 복구 안내를 보내드립니다. 메일이 오지 않으면 잠시 후 다시 시도하세요.',
    };
  });

  app.post(recoveryConfirmPath, { config: { rateLimit: addressRateLimit(10) } }, async request => {
    recovery.assertConfigured();
    const { token, newPassword } = recoveryConfirmSchema.parse(request.body);
    const reset = await recovery.resetPassword(token, newPassword);
    logEvent(request.log, { event: 'account.password_reset' });
    return reset;
  });
}
