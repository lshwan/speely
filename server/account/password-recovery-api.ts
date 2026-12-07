import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Store } from '../store';
import { ApiError } from '../api-errors';
import { addressRateLimit } from '../rate-limit-keys';
import { hash } from '../hashing';
import { EmailVerification } from './email-verification';
import { PasswordResetGrants } from './password-reset-grants';
import { passwordInput } from './passwords';
import { emailMaxLength } from '../../domain/auth-fields';
import { MailTasks } from '../mail/mail-tasks';
import { logEvent } from '../telemetry/server-logger';
import type { RecoveryRequestOutcome } from '../telemetry/log-records';
import type { Database } from '../../db/database';

export interface RecoveryMailDelivery {
  sendPasswordReset(
    message: { to: string; token: string; expiresAt: number },
    options: { signal: AbortSignal },
  ): Promise<void>;
}

export const recoveryRequestPath = '/api/auth/recovery/request';

export const recoveryConfirmPath = '/api/auth/recovery/confirm';

export async function registerPasswordRecoveryApi(
  app: FastifyInstance,
  store: Store,
  delivery?: RecoveryMailDelivery,
) {
  const grants = delivery ? await PasswordResetGrants.create(store) : null;
  const proof = delivery ? await EmailVerification.create(store) : null;
  const tasks = new MailTasks();
  app.addHook('onClose', () => tasks.close());

  if (delivery) await createRecoveryMailCooldownTable(store.db);

  const available = () => {
    if (!grants || !proof || !delivery)
      throw new ApiError(503, '계정 복구 메일 발송이 아직 준비되지 않았어요.');
    return { grants, proof, delivery };
  };

  async function sendRecoveryMail(email: string): Promise<RecoveryRequestOutcome> {
    const { grants, proof, delivery } = available();
    const user = await store.db.prepare('SELECT id FROM users WHERE email=?').get(email);
    if (!user || !(await proof.isVerified(String(user.id)))) return 'not_eligible';
    if (!tasks.available) return 'mail_busy';
    const userId = String(user.id);
    const throttled = new Error('Recovery cooldown');
    let grant: { token: string; expiresAt: number } | null = null;

    try {
      grant = await grants.issue(userId, Date.now() + 30 * 60_000, async () => {
        const now = Date.now(),
          previous = await store.db
            .prepare('SELECT next_at FROM recovery_mail_cooldowns WHERE user_id=?')
            .get(userId);

        if (previous && Number(previous.next_at) > now) throw throttled;
        if (!(await proof.isVerified(userId))) return false;
        await store.db
          .prepare(
            'INSERT INTO recovery_mail_cooldowns VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET next_at=excluded.next_at',
          )
          .run(userId, now + 60_000);
        return true;
      });
    } catch (error) {
      if (error !== throttled) throw error;
      return 'cooldown';
    }
    if (!grant) return 'not_eligible';

    const issued = grant;
    const retire = async () => {
      await store.db
        .prepare('DELETE FROM password_reset_grants WHERE token_hash=? AND user_id=?')
        .run(hash(issued.token), userId);
    };
    const started = tasks.start(
      signal =>
        delivery.sendPasswordReset(
          { to: email, token: issued.token, expiresAt: issued.expiresAt },
          { signal },
        ),
      retire,
    );
    if (started) return 'mail_queued';
    await retire();
    return 'mail_busy';
  }

  app.post(recoveryRequestPath, { config: { rateLimit: addressRateLimit(3) } }, async req => {
    available();
    const { email } = z
      .object({
        email: z
          .email()
          .max(emailMaxLength)
          .transform(s => s.toLowerCase()),
      })
      .strict()
      .parse(req.body);

    // Identical public response for absent, unverified and deliverable accounts.
    // Delivery errors must not disclose whether an address is registered.
    const outcome = await sendRecoveryMail(email);
    logEvent(req.log, { event: 'account.recovery_requested', outcome });
    return {
      ok: true,
      message:
        '인증된 계정이면 복구 안내를 보내드립니다. 메일이 오지 않으면 잠시 후 다시 시도하세요.',
    };
  });

  app.post(recoveryConfirmPath, { config: { rateLimit: addressRateLimit(10) } }, async req => {
    const { grants } = available();
    const { token, newPassword } = z
      .object({ token: z.string().regex(/^[a-f0-9]{64}$/), newPassword: passwordInput })
      .strict()
      .parse(req.body);
    const reset = await grants.resetPassword(token, newPassword);
    logEvent(req.log, { event: 'account.password_reset' });
    return reset;
  });
}

export async function createRecoveryMailCooldownTable(database: Database): Promise<void> {
  await database.exec(`CREATE TABLE IF NOT EXISTS recovery_mail_cooldowns(
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,next_at BIGINT NOT NULL)`);
}
