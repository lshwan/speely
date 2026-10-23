import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { z } from 'zod';
import { latestMail } from '../../device/helpers/mail-outbox';
import type { AcceptanceTarget } from './acceptance-target';

/** A key that can read the mail the deployment sent (Resend "full access"); staging's own key when it has that permission. */
export const resendReadKeyVariable = 'SPEELY_ACCEPTANCE_RESEND_API_KEY';

/** The outbox file a local production-mode server writes instead of sending (scripts/regression/acceptance-local-server.ts). */
export const mailOutboxVariable = 'SPEELY_ACCEPTANCE_MAIL_OUTBOX';

export type MailKind = 'verify' | 'recover';

export type MailboxSettings = { type: 'resend'; apiKey: string } | { type: 'outbox'; path: string };

/** Where the cases read account mail: Resend's record of what it sent, or a local server's outbox. */
export type Mailbox = {
  /** A fresh address no real person reads. */
  newAddress: () => string;
  /** The token of the newest link of this kind mailed to this address. */
  awaitToken: (query: { kind: MailKind; to: string }) => Promise<string>;
};

const resendApi = 'https://api.resend.com/emails';
// Resend delivers to its test recipient without reaching any inbox; the label keeps each case's mail apart.
const resendTestRecipientDomain = 'resend.dev';
const mailTimeoutMs = 60000;
const pollIntervalsMs = [2000];
// Resend lists the newest first; a case's mail is among the last few the deployment sent.
const resendListLimit = 100;
const subjects: Readonly<Record<MailKind, string>> = Object.freeze({
  verify: 'Speely 이메일 인증',
  recover: 'Speely 비밀번호 재설정',
});

const accountLinkHash = /^#(verify|recover)=([a-f0-9]{64})$/;

const resendListSchema = z.object({
  data: z.array(z.object({ id: z.string(), to: z.array(z.string()), subject: z.string() })),
});
const resendEmailSchema = z.object({ text: z.string() });

/** Mail is read from Resend against a deployment, and from the outbox file only against a local server. */
export function mailboxSettings(
  env: Record<string, string | undefined>,
  target: AcceptanceTarget,
): MailboxSettings {
  const apiKey = env[resendReadKeyVariable];
  const outbox = env[mailOutboxVariable];
  if (apiKey && outbox)
    throw new Error(`Set only one of ${resendReadKeyVariable} and ${mailOutboxVariable}`);
  if (apiKey) return { type: 'resend', apiKey };
  if (outbox && target.kind === 'loopback') return { type: 'outbox', path: outbox };
  if (outbox)
    throw new Error(`${mailOutboxVariable} is for a local server; ${target.origin} needs Resend`);
  throw new Error(
    `Set ${resendReadKeyVariable} to a Resend key that can read sent mail, so the cases can open their mailed links`,
  );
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

async function resendToken(
  apiKey: string,
  { kind, to, origin }: { kind: MailKind; to: string; origin: string },
): Promise<string | undefined> {
  const list = resendListSchema.parse(await resendJson(apiKey, `?limit=${resendListLimit}`));
  const sent = list.data.find(email => email.to.includes(to) && email.subject === subjects[kind]);
  if (!sent) return undefined;
  const email = resendEmailSchema.parse(await resendJson(apiKey, `/${sent.id}`));
  return mailedToken(email.text, { kind, origin });
}

async function awaitDefined(read: () => Promise<string | undefined>): Promise<string> {
  let token: string | undefined;
  await expect
    .poll(
      async () => {
        token = await read();
        return token;
      },
      { timeout: mailTimeoutMs, intervals: pollIntervalsMs },
    )
    .toBeDefined();
  if (token === undefined) throw new Error('no mailed link arrived');
  return token;
}

export function openMailbox(settings: MailboxSettings, target: AcceptanceTarget): Mailbox {
  switch (settings.type) {
    case 'resend':
      return {
        newAddress: () => `delivered+acceptance-${randomUUID()}@${resendTestRecipientDomain}`,
        awaitToken: query =>
          awaitDefined(() => resendToken(settings.apiKey, { ...query, origin: target.origin })),
      };
    case 'outbox':
      return {
        newAddress: () => `acceptance-${randomUUID()}@example.test`,
        awaitToken: query =>
          awaitDefined(async () => (await latestMail(settings.path, query))?.token),
      };
    default: {
      const unhandled: never = settings;
      throw new Error(`Unknown mailbox ${String(unhandled)}`);
    }
  }
}
