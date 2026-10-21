import { z } from 'zod';
import type { FastifyBaseLogger } from 'fastify';
import { logEvent, silentLogger } from '../telemetry/server-logger';
import { tracedFetch } from '../telemetry/tracing';
import type { VerificationMailDelivery } from '../account/email-verification-api';
import type { RecoveryMailDelivery } from '../account/password-recovery-api';

const namedSenderPattern = /^([^<>"\\\p{Cc}]+) <([^<>\s]+)>$/u;

/** Accepts `sender@example.com` or `Display Name <sender@example.com>`. */
function isMailSender(sender: string | undefined): boolean {
  if (!sender) return false;
  const named = namedSenderPattern.exec(sender);
  if (named && named[1].trim() !== named[1]) return false;
  const address = named ? named[2] : sender;
  return z.email().safeParse(address).success;
}

export function transactionalMail(
  env: Record<string, string | undefined>,
  transport: typeof fetch = fetch,
  logger: FastifyBaseLogger = silentLogger(),
): (VerificationMailDelivery & RecoveryMailDelivery) | undefined {
  const values = [
    env.SPEELY_MAIL_PROVIDER,
    env.SPEELY_MAIL_API_KEY,
    env.SPEELY_MAIL_FROM,
    env.SPEELY_PUBLIC_WEB_ORIGIN,
  ];
  if (values.every(v => !v)) return undefined;
  let origin: URL;

  try {
    if (
      env.SPEELY_MAIL_PROVIDER !== 'resend' ||
      !env.SPEELY_MAIL_API_KEY ||
      /[\s\r\n]/.test(env.SPEELY_MAIL_API_KEY) ||
      !isMailSender(env.SPEELY_MAIL_FROM)
    )
      throw Error();

    origin = new URL(env.SPEELY_PUBLIC_WEB_ORIGIN!);

    if (
      origin.protocol !== 'https:' ||
      origin.username ||
      origin.password ||
      origin.search ||
      origin.hash ||
      origin.pathname !== '/'
    )
      throw Error();
  } catch {
    throw Error(
      'Incomplete or invalid transactional mail configuration. Use Resend, a sender email and an HTTPS web origin.',
    );
  }

  const send = async (
    kind: 'verify' | 'recover',
    message: { to: string; token: string; expiresAt: number },
    options: { signal: AbortSignal },
  ) => {
    if (
      !z.email().safeParse(message.to).success ||
      !/^[a-f0-9]{64}$/.test(message.token) ||
      !Number.isSafeInteger(message.expiresAt) ||
      message.expiresAt <= Date.now()
    )
      throw Error('Invalid mail message');

    options.signal.throwIfAborted();
    const link = new URL('/#' + kind + '=' + message.token, origin);
    const subject = kind === 'verify' ? 'Speely 이메일 인증' : 'Speely 비밀번호 재설정';
    const text = `${subject}\n\n아래 링크를 열어 진행해 주세요. 링크는 발급 후 30분 동안 한 번만 사용할 수 있어요.\n${link.href}\n\n요청하지 않았다면 이 메일을 무시하세요.`;

    const tracedTransport = tracedFetch('mail.send', transport);
    const startedAt = performance.now();
    const body = JSON.stringify({ from: env.SPEELY_MAIL_FROM, to: [message.to], subject, text });
    const logSend = (outcome: 'accepted' | 'rejected' | 'network_error') =>
      logEvent(logger, {
        event: 'mail.sent',
        template: kind,
        outcome,
        provider: 'resend',
        latencyMs: Math.round(performance.now() - startedAt),
        requestBytes: Buffer.byteLength(body),
        ...(httpStatus === undefined ? {} : { httpStatus }),
        ...(providerMessageId === undefined ? {} : { providerMessageId }),
      });
    let httpStatus: number | undefined;
    let providerMessageId: string | undefined;

    try {
      const response = await tracedTransport('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        signal: options.signal,
        headers: {
          Authorization: 'Bearer ' + env.SPEELY_MAIL_API_KEY,
          'Content-Type': 'application/json',
        },
        body,
      });
      httpStatus = response.status;

      if (!response.ok) {
        await response.body?.cancel();
        throw Error();
      }

      const result = await response.json();
      if (typeof result?.id !== 'string' || !result.id) throw Error();
      if (/^[\w.:-]{1,100}$/.test(result.id)) providerMessageId = result.id;
    } catch {
      logSend(httpStatus === undefined ? 'network_error' : 'rejected');
      throw Error('Mail provider did not confirm acceptance.');
    }

    logSend('accepted');
  };

  return {
    sendVerification: (m, o) => send('verify', m, o),
    sendPasswordReset: (m, o) => send('recover', m, o),
  };
}
