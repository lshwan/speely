import { readFile } from 'node:fs/promises';
import { z } from 'zod';

// The suite server's mail provider is replaced by this file; it holds links for synthetic accounts only.
export const mailOutboxVariable = 'SPEELY_DEVICE_MAIL_OUTBOX';

const capturedMailSchema = z.object({
  kind: z.enum(['verify', 'recover']),
  to: z.string(),
  token: z.string().regex(/^[a-f0-9]{64}$/),
});
export type CapturedMail = z.infer<typeof capturedMailSchema>;

const mailLink = /https:\/\/[^/\s]+\/#(verify|recover)=([a-f0-9]{64})/;

/** The account link a Resend request body carries, or undefined when it carries none. */
export function capturedMail(requestBody: string): CapturedMail | undefined {
  const body = z
    .object({ to: z.array(z.string()).length(1), text: z.string() })
    .parse(JSON.parse(requestBody));
  const link = mailLink.exec(body.text);
  if (!link) return undefined;
  return capturedMailSchema.parse({ kind: link[1], to: body.to[0], token: link[2] });
}

/** The newest link of this kind the server sent to this address, if any. */
export async function latestMail(
  outboxPath: string,
  { kind, to }: Pick<CapturedMail, 'kind' | 'to'>,
): Promise<CapturedMail | undefined> {
  const text = await readFile(outboxPath, 'utf8').catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return '';
    throw error;
  });

  return text
    .split('\n')
    .filter(Boolean)
    .map(line => capturedMailSchema.parse(JSON.parse(line)))
    .filter(mail => mail.kind === kind && mail.to === to)
    .at(-1);
}
