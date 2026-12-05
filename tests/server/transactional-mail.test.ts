import { it, expect, vi } from 'vitest';
import {
  mailSettings,
  transactionalMail,
  type MailSettings,
} from '../../server/mail/transactional-mail';
import { capturedLog } from './captured-log';

const env = {
  SPEELY_MAIL_PROVIDER: 'resend',
  SPEELY_MAIL_API_KEY: 'test-secret-key',
  SPEELY_MAIL_FROM: 'sender@example.test',
  SPEELY_PUBLIC_WEB_ORIGIN: 'https://speely.example.test',
};

function configuredMail(environment: Record<string, string>): MailSettings {
  const settings = mailSettings(environment);
  if (!settings) throw new Error('mail settings should be configured');
  return settings;
}

const message = {
  to: 'recipient@example.test',
  token: 'c'.repeat(64),
  expiresAt: Date.now() + 60000,
};

it('stays disabled without configuration and rejects partial or unsafe configuration without secrets', () => {
  expect(mailSettings({})).toBeUndefined();

  for (const config of [
    { SPEELY_MAIL_API_KEY: env.SPEELY_MAIL_API_KEY },
    { ...env, SPEELY_PUBLIC_WEB_ORIGIN: 'http://example.test' },
    { ...env, SPEELY_PUBLIC_WEB_ORIGIN: 'https://user:secret@example.test' },
    { ...env, SPEELY_PUBLIC_WEB_ORIGIN: 'https://example.test/?next=bad' },
    { ...env, SPEELY_MAIL_FROM: 'bad\r\nBcc:target@example.test' },
    { ...env, SPEELY_MAIL_FROM: 'Speely\r\nBcc: <sender@example.test>' },
    { ...env, SPEELY_MAIL_FROM: '"Speely" <sender@example.test>' },
    { ...env, SPEELY_MAIL_FROM: ' Speely <sender@example.test>' },
    { ...env, SPEELY_MAIL_FROM: 'Speely <not-an-address>' },
  ]) {
    expect(() => mailSettings(config)).toThrow('configuration');

    try {
      mailSettings(config);
    } catch (e) {
      expect(String(e)).not.toContain(env.SPEELY_MAIL_API_KEY);
    }
  }
});

it('builds distinct fragment links and transmits only the intended mail fields with cancellation and no redirects', async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockImplementation(
      async () => new Response(JSON.stringify({ id: 'mail-id' }), { status: 200 }),
    );

  const mail = transactionalMail(configuredMail(env), transport),
    signal = new AbortController().signal;

  await mail.sendVerification(message, { signal });
  await mail.sendPasswordReset(message, { signal });

  for (const [i, kind] of ['verify', 'recover'].entries()) {
    const [url, options] = transport.mock.calls[i];
    expect(url).toBe('https://api.resend.com/emails');
    expect(options?.signal).toBe(signal);
    expect(options?.redirect).toBe('error');
    const body = JSON.parse(String(options?.body));
    expect(Object.keys(body).sort()).toEqual(['from', 'subject', 'text', 'to']);
    expect(body.to).toEqual([message.to]);
    expect(body.text).toContain('https://speely.example.test/#' + kind + '=' + message.token);
  }
});

it('redacts provider errors and refuses already aborted delivery', async () => {
  const transport = vi
      .fn<typeof fetch>()
      .mockRejectedValue(Error('provider-secret-' + message.token)),
    mail = transactionalMail(configuredMail(env), transport);

  await expect(
    mail.sendVerification(message, { signal: new AbortController().signal }),
  ).rejects.toThrow('did not confirm');

  const aborted = new AbortController();
  aborted.abort();
  await expect(mail.sendPasswordReset(message, { signal: aborted.signal })).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(1);
});

it('sends from a display-name sender exactly as configured', async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockImplementation(
      async () => new Response(JSON.stringify({ id: 'mail-id' }), { status: 200 }),
    );
  const sender = 'Speely <noreply@example.test>';
  const mail = transactionalMail(configuredMail({ ...env, SPEELY_MAIL_FROM: sender }), transport);

  await mail.sendVerification(message, { signal: new AbortController().signal });

  const requestBody = transport.mock.calls[0][1]?.body;
  if (typeof requestBody !== 'string') throw new Error('mail request body should be JSON text');
  expect(JSON.parse(requestBody).from).toBe(sender);
});

it('logs each send with its template and provider status, never the recipient or link', async () => {
  const { logger, lines, raw } = capturedLog();
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'resend-message-1' }), { status: 200 }),
    )
    .mockResolvedValueOnce(new Response('{}', { status: 422 }));
  const mail = transactionalMail(configuredMail(env), transport, logger);

  await mail.sendVerification(message, { signal: new AbortController().signal });
  await expect(
    mail.sendPasswordReset(message, { signal: new AbortController().signal }),
  ).rejects.toThrow();

  expect(lines).toEqual([
    expect.objectContaining({
      severity: 'INFO',
      event: 'mail.sent',
      template: 'verify',
      outcome: 'accepted',
      provider: 'resend',
      httpStatus: 200,
      providerMessageId: 'resend-message-1',
    }),
    expect.objectContaining({
      severity: 'WARNING',
      event: 'mail.sent',
      template: 'recover',
      outcome: 'rejected',
      httpStatus: 422,
    }),
  ]);
  for (const secret of [message.to, message.token, env.SPEELY_MAIL_API_KEY, env.SPEELY_MAIL_FROM])
    expect(raw.join('')).not.toContain(secret);
});
