import { appendFileSync } from 'node:fs';
import { capturedMail, mailOutboxVariable } from './mail-outbox';

// Preloaded into the device suite's server only (node --import): Resend requests land in the outbox file instead.
const resendUrl = 'https://api.resend.com/emails';
const outboxPath = process.env[mailOutboxVariable];
if (!outboxPath) throw new Error(`${mailOutboxVariable} must name the run's mail outbox`);

const upstreamFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (url !== resendUrl) return upstreamFetch(input, init);

  // server/mail/transactional-mail.ts always sends a JSON string body.
  if (typeof init?.body !== 'string') throw new Error('unexpected Resend request body');
  const mail = capturedMail(init.body);
  // A one-off write at mail time; the server awaits this fetch, so the line exists before its response.
  if (mail) appendFileSync(outboxPath, `${JSON.stringify(mail)}\n`, { mode: 0o600 });
  return new Response(JSON.stringify({ id: `device-${crypto.randomUUID()}` }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};
