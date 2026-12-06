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

/** How card usage reaches the app: a captured SMS or notification, a statement file, or a pasted table. */
export const issuerInputPaths = ['sms', 'notification', 'file', 'table'] as const;

export type IssuerInputPath = (typeof issuerInputPaths)[number];

/** The extraction eval's sample splits; a report scores one of them. */
export const extractionEvalSplits = ['development', 'final'] as const;

/**
 * What backs one issuer on one input path. `syntheticSample`: the eval corpus holds a made-up
 * sample with a payment, which says nothing about real messages. `real`: an eval report on real
 * samples of that split scored the cell, named by the report's sample-set hash.
 */
const issuerPathStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unchecked') }).strict(),
  z.object({ status: z.literal('syntheticSample') }).strict(),
  z
    .object({
      status: z.literal('real'),
      split: z.enum(extractionEvalSplits),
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

const syntheticSample = Object.freeze({ status: 'syntheticSample' } as const);

/**
 * The one record of each issuer's status per input path. `tests/tooling/issuer-support.test.ts`
 * pins its sample cells to the eval corpus; `experiments/server-model/check-issuer-support.ts`
 * checks its `real` cells against eval reports (docs/research/extraction-evaluation.md).
 */
export const issuerSupport = Object.freeze({
  신한: { sms: syntheticSample, notification: unchecked, file: unchecked, table: unchecked },
  삼성: { sms: syntheticSample, notification: unchecked, file: unchecked, table: syntheticSample },
  현대: { sms: unchecked, notification: syntheticSample, file: unchecked, table: unchecked },
  KB국민: { sms: syntheticSample, notification: unchecked, file: unchecked, table: unchecked },
  롯데: { sms: unchecked, notification: unchecked, file: unchecked, table: unchecked },
  우리: { sms: unchecked, notification: unchecked, file: unchecked, table: unchecked },
  하나: { sms: syntheticSample, notification: unchecked, file: unchecked, table: unchecked },
  NH농협: { sms: syntheticSample, notification: unchecked, file: unchecked, table: unchecked },
  BC: { sms: unchecked, notification: unchecked, file: syntheticSample, table: unchecked },
} as const satisfies IssuerSupportTable);
