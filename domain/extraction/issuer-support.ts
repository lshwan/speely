import { z } from 'zod';
import { dateSchema } from '../contracts';

/** The nine card issuers the MVP names, by the short name the app shows. */
export const cardIssuers = [
  '신한',
  '삼성',
  '현대',
  'KB국민',
  '롯데',
  '우리',
  '하나',
  'NH농협',
  'BC',
] as const;

export type CardIssuer = (typeof cardIssuers)[number];

/** How card usage reaches the app: a captured SMS or notification, a statement file, or a pasted table. */
export const issuerInputPaths = ['sms', 'notification', 'file', 'table'] as const;

export type IssuerInputPath = (typeof issuerInputPaths)[number];

/**
 * What the extraction eval has shown for one issuer on one input path. Only `real` may be read as
 * working for that issuer, and it names the eval run that showed it.
 */
export const issuerPathStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unchecked') }).strict(),
  z.object({ status: z.literal('synthetic') }).strict(),
  z
    .object({
      status: z.literal('real'),
      checkedOn: dateSchema,
      sampleSetSha256: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
]);

export type IssuerPathStatus = z.infer<typeof issuerPathStatusSchema>;

const pathStatusesSchema = z.record(z.enum(issuerInputPaths), issuerPathStatusSchema);

export const issuerSupportTableSchema = z.record(z.enum(cardIssuers), pathStatusesSchema);

export type IssuerSupportTable = z.infer<typeof issuerSupportTableSchema>;

const unchecked = Object.freeze({ status: 'unchecked' } as const);

const synthetic = Object.freeze({ status: 'synthetic' } as const);

/**
 * The one record of each issuer's status per input path. `tests/tooling/issuer-support.test.ts`
 * pins it against the extraction eval's corpus; docs/research/extraction-evaluation.md says how a
 * cell moves to `real`.
 */
export const issuerSupport = Object.freeze({
  신한: { sms: synthetic, notification: unchecked, file: unchecked, table: unchecked },
  삼성: { sms: synthetic, notification: unchecked, file: unchecked, table: synthetic },
  현대: { sms: unchecked, notification: synthetic, file: unchecked, table: unchecked },
  KB국민: { sms: synthetic, notification: unchecked, file: unchecked, table: unchecked },
  롯데: { sms: unchecked, notification: unchecked, file: unchecked, table: unchecked },
  우리: { sms: unchecked, notification: unchecked, file: unchecked, table: unchecked },
  하나: { sms: synthetic, notification: unchecked, file: unchecked, table: unchecked },
  NH농협: { sms: synthetic, notification: unchecked, file: unchecked, table: unchecked },
  BC: { sms: unchecked, notification: unchecked, file: synthetic, table: unchecked },
} as const satisfies IssuerSupportTable);
