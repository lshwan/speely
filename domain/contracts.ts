import { z } from 'zod';

export const categorySchema = z.enum([
  '식비',
  '카페',
  '장보기',
  '쇼핑',
  '교통',
  '주거',
  '의료',
  '문화',
  '여행',
  '기타',
]);

export const groupCategoryInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .regex(/^[^\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+$/)
      .transform(value => value.normalize('NFC')),
    baseCategory: categorySchema,
  })
  .strict();

export const groupCategoryUpdateSchema = z
  .object({
    name: groupCategoryInputSchema.shape.name,
    archived: z.boolean(),
    revision: z.number().int().positive(),
  })
  .strict();

export type GroupCategory = {
  id: string;
  name: string;
  baseCategory: z.infer<typeof categorySchema>;
  archived: boolean;
  revision: number;
};

const sourceSchema = z.enum(['sms', 'notification', 'file', 'paste', 'manual']);

const text = (max: number) => z.string().trim().min(1).max(max);

export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(value => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
  }, '실제 존재하는 날짜가 필요합니다.');

const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

export const maximumAmountWon = 1_000_000_000;

export const maximumInstallmentMonths = 60;

const moneySchema = z.number().int().min(1).max(maximumAmountWon);

const eventSchema = z.enum(['purchase', 'refund']);

/** The most transactions one save request may carry. */
export const transactionSaveLimit = 100;

// This payload deliberately has no raw SMS, account number, approval number or free-form memo.
export const transactionInputSchema = z
  .object({
    clientId: z.uuid(),
    merchant: text(120),
    issuer: text(40),
    amount: moneySchema,
    currency: z.literal('KRW'),
    date: dateSchema,
    time: timeSchema.nullable(),
    kind: eventSchema,
    installments: z.number().int().min(1).max(maximumInstallmentMonths),
    category: categorySchema,
    groupCategoryId: z.uuid().nullable().optional(),
    classification: z.enum(['suggested', 'confirmed']),
    source: sourceSchema,
    sourceKey: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    refundOf: z.uuid().nullable(),
    payerId: z.uuid().nullable().optional(),
    consumerId: z.uuid().nullable().optional(),
  })
  .strict();

export type TransactionInput = z.infer<typeof transactionInputSchema>;

export type Transaction = TransactionInput & {
  id: string;
  ownerId: string;
  groupId: string;
  revision: number;
  createdAt: string;
  patternSuggestion?: { category: z.infer<typeof categorySchema> };
};

export const periodSchema = z.enum(['this-month', 'last-month', 'this-week', 'all', 'custom']);

export type Period = z.infer<typeof periodSchema>;

const queryFilters = {
  ownerId: z.uuid().nullable(),
  payerId: z.uuid().nullable().optional(),
  consumerId: z.uuid().nullable().optional(),
  category: categorySchema.nullable(),
  groupCategoryId: z.uuid().nullable().optional(),
  merchant: z.string().max(120).nullable(),
};

const ignoredDateSchema = dateSchema.transform(() => undefined).optional();

// Stored dashboards keep the dates of a period switched away from custom; they parse and are dropped.
const relativeQuerySchema = z
  .object({
    period: periodSchema.exclude(['custom']),
    from: ignoredDateSchema,
    to: ignoredDateSchema,
    ...queryFilters,
  })
  .strict();

const customQuerySchema = z
  .object({ period: z.literal('custom'), from: dateSchema, to: dateSchema, ...queryFilters })
  .strict()
  .refine(query => query.from <= query.to, '기간의 시작일과 종료일을 확인하세요.');

export const querySchema = z.discriminatedUnion('period', [relativeQuerySchema, customQuerySchema]);

export type LedgerQuery = z.infer<typeof querySchema>;

export type CustomQuery = z.infer<typeof customQuerySchema>;

const colorSchema = z.string().regex(/^#[a-fA-F0-9]{6}$/);

export const widgetSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['total', 'bars', 'calendar', 'receipt', 'gauge', 'note', 'sticker']),
    title: text(60),
    query: querySchema,
    width: z.enum(['half', 'full']),
    color: colorSchema,
    rotation: z.number().min(-8).max(8),
    content: z.string().max(500),
    budget: moneySchema.nullable(),
  })
  .strict();

export const dashboardSchema = z
  .object({
    version: z.literal(1),
    title: text(60),
    theme: z.enum(['paper', 'peach', 'sage', 'midnight']),
    font: z.enum(['sans', 'serif', 'hand']),
    widgets: z.array(widgetSchema).min(1).max(24),
  })
  .strict()
  .refine(doc => new Set(doc.widgets.map(w => w.id)).size === doc.widgets.length, '중복된 요소 ID');

export type Dashboard = z.infer<typeof dashboardSchema>;

export type Widget = z.infer<typeof widgetSchema>;

export const ruleSchema = z
  .object({
    merchantContains: text(80),
    maxAmount: moneySchema.nullable(),
    startHour: z.number().int().min(0).max(23).nullable(),
    endHour: z.number().int().min(0).max(23).nullable(),
    category: categorySchema,
    groupCategoryId: z.uuid().nullable().optional(),
  })
  .strict()
  .refine(
    r =>
      (r.startHour === null && r.endHour === null) ||
      (r.startHour !== null && r.endHour !== null && r.startHour <= r.endHour),
    '시간 범위를 확인하세요.',
  );

export type ClassificationRule = z.infer<typeof ruleSchema>;

// Evidence is kept on the device. Each field is paired with its exact source substring.
export const extractedTransactionSchema = z
  .object({
    issuer: z.string().max(40).nullable(),
    merchant: z.string().max(120).nullable(),
    amount: moneySchema.nullable(),
    currency: z.string().max(5).nullable(),
    date: dateSchema.nullable(),
    time: timeSchema.nullable(),
    kind: eventSchema.nullable(),
    installments: z.number().int().min(1).max(maximumInstallmentMonths).nullable(),
    category: categorySchema,
    evidence: z
      .object({
        issuer: z.string().max(100).nullable(),
        merchant: z.string().max(200).nullable(),
        amount: z.string().max(60).nullable(),
        date: z.string().max(60).nullable(),
        time: z.string().max(30).nullable(),
        kind: z.string().max(60).nullable(),
      })
      .strict(),
  })
  .strict();

export const extractionSchema = z
  .object({ transactions: z.array(extractedTransactionSchema).max(100) })
  .strict();

export type ExtractedTransaction = z.infer<typeof extractedTransactionSchema>;

export const memberSchema = z.object({ id: z.string(), name: z.string() });

/** An unused invite as its creator sees it again: never the code, which the server keeps only hashed. */
export const pendingInviteSchema = z.object({ id: z.string(), expiresAt: z.number().int() });

export const createdInviteSchema = pendingInviteSchema.extend({ token: z.string() });

const groupSummarySchema = z.object({ id: z.string(), name: z.string(), ownerId: z.string() });

const consentStateSchema = z.object({
  enabled: z.boolean(),
  version: z.string(),
  updatedAt: z.string().nullable(),
});

export const accountNameMaxLength = 40;

/** Required after trimming, so a name of spaces alone is refused by the form and the server alike. */
export const accountNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(accountNameMaxLength)
  .refine(name => !name.includes('\u0000'));

export const accountSummarySchema = z.object({
  user: memberSchema,
  csrf: z.string(),
  groups: z.array(groupSummarySchema),
  consent: consentStateSchema,
  categoriesAgreed: z.boolean(),
});

export type Member = z.infer<typeof memberSchema>;

export type PendingInvite = z.infer<typeof pendingInviteSchema>;

export type CreatedInvite = z.infer<typeof createdInviteSchema>;

export type GroupSummary = z.infer<typeof groupSummarySchema>;

export type ConsentState = z.infer<typeof consentStateSchema>;

export type AccountSummary = z.infer<typeof accountSummarySchema>;
