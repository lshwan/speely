import { withMailDeadline } from '../mail/mail-deadline';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Store } from '../store';
import { ApiError } from '../api-errors';
import { addressRateLimit } from '../rate-limit-keys';
import { hash } from '../hashing';
import { hasLiveSession } from '../auth/sessions';
import { storedPasswordHash } from '../auth/credentials';
import { requestSessionHash } from '../auth/session-cookie';
import { passwordInput, passwordMatches } from './passwords';
import { EmailVerification } from './email-verification';
import { logEvent } from '../telemetry/server-logger';

export interface VerificationMailDelivery {
  sendVerification(
    message: { to: string; token: string; expiresAt: number },
    options: { signal: AbortSignal },
  ): Promise<void>;
}

export async function registerEmailVerificationApi(
  app: FastifyInstance,
  store: Store,
  delivery?: VerificationMailDelivery,
) {
  const proof = delivery ? await EmailVerification.create(store) : null;

  const available = () => {
    if (!proof || !delivery) throw new ApiError(503, '이메일 인증 발송이 아직 준비되지 않았어요.');
    return { proof, delivery };
  };

  app.get('/api/account/email-verification', async req => ({
    available: !!proof,
    verified: proof ? await proof.isVerified(req.userId) : false,
  }));

  app.post(
    '/api/account/email-verification/request',
    { config: { rateLimit: addressRateLimit(3) } },
    async req => {
      const { proof, delivery } = available();
      const { currentPassword } = z
        .object({ currentPassword: passwordInput })
        .strict()
        .parse(req.body);
      const currentHash = await storedPasswordHash(store.db, req.userId);
      if (!currentHash || !(await passwordMatches(currentPassword, currentHash)))
        throw new ApiError(400, '현재 비밀번호를 확인하세요.');

      const grant = await proof.issue(req.userId, async () => {
        // Password hashing yielded; logout, expiry, deletion and credential changes
        // must be rechecked inside the same write transaction as issuance.
        return (
          (await hasLiveSession(store.db, {
            tokenHash: requestSessionHash(req),
            userId: req.userId,
          })) && (await storedPasswordHash(store.db, req.userId)) === currentHash
        );
      });

      try {
        await withMailDeadline(signal =>
          delivery.sendVerification(
            { to: grant.email, token: grant.token, expiresAt: grant.expiresAt },
            { signal },
          ),
        );
      } catch {
        // Delivery may have happened despite an error. Retire exactly this link,
        // preserving a newer request that was issued while delivery was pending.
        await store.db
          .prepare('DELETE FROM email_verification_grants WHERE token_hash=? AND user_id=?')
          .run(hash(grant.token), req.userId);
        throw new ApiError(503, '인증 메일 발송을 확인하지 못했어요. 잠시 후 다시 요청하세요.');
      }

      logEvent(req.log, { event: 'account.verification_requested', accountId: req.userId });
      return { ok: true };
    },
  );

  app.post(
    '/api/account/email-verification/confirm',
    { config: { rateLimit: addressRateLimit(10) } },
    async req => {
      const { proof } = available();
      const { token } = z
        .object({ token: z.string().regex(/^[a-f0-9]{64}$/) })
        .strict()
        .parse(req.body);

      const confirmed = await proof.confirm(req.userId, token);
      logEvent(req.log, { event: 'account.verified', accountId: req.userId });
      return confirmed;
    },
  );
}
