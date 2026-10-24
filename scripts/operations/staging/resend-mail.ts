import { randomUUID } from 'node:crypto';
import { z } from 'zod';

/** A key that can read the mail the deployment sent (Resend "full access"); staging's own key when it has that permission. */
export const resendReadKeyVariable = 'SPEELY_ACCEPTANCE_RESEND_API_KEY';

export type MailKind = 'verify' | 'recover';

/** Which link to look for: the newest of this kind mailed to this address, pointing at this deployment. */
export type MailQuery = { kind: MailKind; to: string; origin: string };

const resendApi = 'https://api.resend.com/emails';

/** Resend delivers to its test recipient without reaching any inbox; the label keeps each address's mail apart. */
export const resendTestRecipientDomain = 'resend.dev';

// Resend lists the newest first; an account's mail is among the last few the deployment sent.
const resendListLimit = 100;

const mailPollIntervalMs = 2000;

const subjects: Readonly<Record<MailKind, string>> = Object.freeze({
  verify: 'Speely 이메일 인증',
  recover: 'Speely 비밀번호 재설정',
});

const accountLinkHash = /^#(verify|recover)=([a-f0-9]{64})$/;

const resendListSchema = z.object({
  data: z.array(z.object({ id: z.string(), to: z.array(z.string()), subject: z.string() })),
});

const resendEmailSchema = z.object({ text: z.string() });

/** A fresh address at Resend's test recipient, which no real person reads. */
export function resendTestAddress(label: string): string {
  return `delivered+${label}-${randomUUID()}@${resendTestRecipientDomain}`;
}

/** The token of a mailed link of this kind, refused when the link does not point at the deployment under test. */
export function mailedToken(
  text: string,
  { kind, origin }: { kind: MailKind; origin: string },
): string | undefined {
  for (const match of text.matchAll(/https:\/\/\S+/g)) {
    const link = new URL(match[0]);
    const [, linkKind, token] = accountLinkHash.exec(link.hash) ?? [];
    if (linkKind !== kind || token === undefined) continue;
    if (link.origin !== origin)
      throw new Error(`The ${kind} mail links to ${link.origin}, not ${origin}`);
    return token;
  }
  return undefined;
}

async function resendJson(apiKey: string, path: string): Promise<unknown> {
  const response = await fetch(`${resendApi}${path}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    redirect: 'error',
  });
  if (!response.ok)
    throw new Error(
      `Resend answered ${response.status} reading sent mail; is the key full access?`,
    );
  return response.json();
}

/** The token of the newest matching link Resend has sent so far; undefined while none has gone out. */
export async function readMailedToken(
  apiKey: string,
  query: MailQuery,
): Promise<string | undefined> {
  const list = resendListSchema.parse(await resendJson(apiKey, `?limit=${resendListLimit}`));
  const sent = list.data.find(
    email => email.to.includes(query.to) && email.subject === subjects[query.kind],
  );
  if (!sent) return undefined;
  const email = resendEmailSchema.parse(await resendJson(apiKey, `/${sent.id}`));
  return mailedToken(email.text, query);
}

/** Polls Resend until the link arrives, or fails after the timeout. */
export async function awaitMailedToken(
  apiKey: string,
  query: MailQuery,
  timeoutMs: number,
): Promise<string> {
  const deadlineMs = Date.now() + timeoutMs;
  for (;;) {
    const token = await readMailedToken(apiKey, query);
    if (token !== undefined) return token;
    if (Date.now() >= deadlineMs)
      throw new Error(`No ${query.kind} mail reached ${query.to} within ${timeoutMs} ms`);
    await new Promise(resolve => setTimeout(resolve, mailPollIntervalMs));
  }
}
