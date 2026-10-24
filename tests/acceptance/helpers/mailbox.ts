import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import {
  readMailedToken,
  resendReadKeyVariable,
  resendTestAddress,
  type MailKind,
} from '../../../scripts/operations/staging/resend-mail';
import { latestMail } from '../../device/helpers/mail-outbox';
import type { AcceptanceTarget } from './acceptance-target';

/** The outbox file a local production-mode server writes instead of sending (scripts/regression/acceptance-local-server.ts). */
export const mailOutboxVariable = 'SPEELY_ACCEPTANCE_MAIL_OUTBOX';

export type MailboxSettings = { type: 'resend'; apiKey: string } | { type: 'outbox'; path: string };

/** Where the cases read account mail: Resend's record of what it sent, or a local server's outbox. */
export type Mailbox = {
  /** A fresh address no real person reads. */
  newAddress: () => string;
  /** The token of the newest link of this kind mailed to this address. */
  awaitToken: (query: { kind: MailKind; to: string }) => Promise<string>;
};

const mailTimeoutMs = 60000;
const pollIntervalsMs = [2000];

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
        newAddress: () => resendTestAddress('acceptance'),
        awaitToken: query =>
          awaitDefined(() => readMailedToken(settings.apiKey, { ...query, origin: target.origin })),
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
