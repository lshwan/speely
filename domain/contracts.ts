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

export const groupCategorySchema = z.object({
  id: z.string(),
  name: z.string(),
  baseCategory: categorySchema,
  archived: z.boolean(),
  revision: z.number().int(),
});

export type GroupCategory = z.infer<typeof groupCategorySchema>;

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

/** A saved transaction as the server returns it; unknown fields from a newer server are dropped. */
export const transactionSchema = z.object({
  ...transactionInputSchema.shape,
  id: z.string(),
  ownerId: z.string(),
  groupId: z.string(),
  revision: z.number().int(),
  createdAt: z.string(),
  patternSuggestion: z.object({ category: categorySchema }).optional(),
  /** Only its recorder ever receives a hidden row; older servers send no flag. */
  hidden: z.boolean().default(false),
});

export type Transaction = z.infer<typeof transactionSchema>;

/** One entry per submitted transaction, in order: whether it matched one already saved, and how the saved one is classified. */
export const transactionSaveResultsSchema = z.array(
  z.object({
    duplicate: z.boolean(),
    transaction: transactionSchema.pick({ classification: true }),
  }),
);

export type TransactionSaveResult = z.infer<typeof transactionSaveResultsSchema>[number];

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
const relativeQueryFields = {
  period: periodSchema.exclude(['custom']),
  from: ignoredDateSchema,
  to: ignoredDateSchema,
  ...queryFilters,
};

const customQueryFields = {
  period: z.literal('custom'),
  from: dateSchema,
  to: dateSchema,
  ...queryFilters,
};

const isOrderedRange = (query: { from: string; to: string }) => query.from <= query.to;

const orderedRangeMessage = '기간의 시작일과 종료일을 확인하세요.';

const customQuerySchema = z
  .strictObject(customQueryFields)
  .refine(isOrderedRange, orderedRangeMessage);

export const querySchema = z.discriminatedUnion('period', [
  z.strictObject(relativeQueryFields),
  customQuerySchema,
]);

export type LedgerQuery = z.infer<typeof querySchema>;

export type CustomQuery = z.infer<typeof customQuerySchema>;

const colorSchema = z.string().regex(/^#[a-fA-F0-9]{6}$/);

export const widgetKindSchema = z.enum([
  'total',
  'bars',
  'calendar',
  'receipt',
  'gauge',
  'note',
  'sticker',
]);

export const widgetWidthSchema = z.enum(['half', 'full']);

/** What each number a total, bars or calendar widget shows is: a sum of won or a count of records. */
export const widgetMeasureSchema = z.enum(['sum', 'count']);

/** What a receipt's bottom line sums: every record in its period, or only the rows it lists. */
export const receiptTotalScopeSchema = z.enum(['period', 'listed']);

export const receiptRowMaximum = 20;

function widgetFields<Query extends z.ZodType>(query: Query) {
  return {
    id: z.uuid(),
    kind: widgetKindSchema,
    title: text(60),
    query,
    width: widgetWidthSchema,
    color: colorSchema,
    rotation: z.number().min(-8).max(8),
    content: z.string().max(500),
    budget: moneySchema.nullable(),
    // Optional so documents saved before them, and by older apps, keep their exact shape; domain/widget-figures.ts resolves the defaults.
    measure: widgetMeasureSchema.optional(),
    rowLimit: z.number().int().min(1).max(receiptRowMaximum).optional(),
    totalScope: receiptTotalScopeSchema.optional(),
  };
}

export const widgetSchema = z.strictObject(widgetFields(querySchema));

export const dashboardThemeSchema = z.enum(['paper', 'peach', 'sage', 'midnight']);

export const dashboardFontSchema = z.enum(['sans', 'serif', 'hand']);

export const dashboardWidgetLimit = 24;

function dashboardFields<Widget extends z.ZodType>(widget: Widget) {
  return {
    version: z.literal(1),
    title: text(60),
    theme: dashboardThemeSchema,
    font: dashboardFontSchema,
    widgets: z.array(widget).min(1).max(dashboardWidgetLimit),
  };
}

const hasUniqueWidgetIds = (doc: { widgets: ReadonlyArray<{ id: string }> }) =>
  new Set(doc.widgets.map(widget => widget.id)).size === doc.widgets.length;

const duplicateWidgetIdMessage = '중복된 요소 ID';

export const dashboardSchema = z
  .strictObject(dashboardFields(widgetSchema))
  .refine(hasUniqueWidgetIds, duplicateWidgetIdMessage);

export type Dashboard = z.infer<typeof dashboardSchema>;

export type Widget = z.infer<typeof widgetSchema>;

// Replies keep a newer server's keys at every level so an older app still loads the document.
const replyQuerySchema = z.discriminatedUnion('period', [
  z.looseObject(relativeQueryFields),
  z.looseObject(customQueryFields).refine(isOrderedRange, orderedRangeMessage),
]);

/** A widget as a reply carries it (a chat answer, a saved dashboard). */
export const replyWidgetSchema = z.looseObject(widgetFields(replyQuerySchema));

const replyDashboardSchema = z
  .looseObject(dashboardFields(replyWidgetSchema))
  .refine(hasUniqueWidgetIds, duplicateWidgetIdMessage);

export const savedDashboardSchema = z.object({
  id: z.string(),
  revision: z.number().int(),
  document: replyDashboardSchema,
});

export type SavedDashboard = z.infer<typeof savedDashboardSchema>;

const ruleFields = {
  merchantContains: text(80),
  maxAmount: moneySchema.nullable(),
  startHour: z.number().int().min(0).max(23).nullable(),
  endHour: z.number().int().min(0).max(23).nullable(),
  category: categorySchema,
  groupCategoryId: z.uuid().nullable().optional(),
};

const hasOrderedHours = (rule: { startHour: number | null; endHour: number | null }) =>
  (rule.startHour === null && rule.endHour === null) ||
  (rule.startHour !== null && rule.endHour !== null && rule.startHour <= rule.endHour);

const hourRangeMessage = '시간 범위를 확인하세요.';

export const ruleSchema = z.strictObject(ruleFields).refine(hasOrderedHours, hourRangeMessage);

export type ClassificationRule = z.infer<typeof ruleSchema>;

const ledgerRuleSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  rule: z.looseObject(ruleFields).refine(hasOrderedHours, hourRangeMessage),
});

export type LedgerRule = z.infer<typeof ledgerRuleSchema>;

export const ledgerRuleListSchema = z.array(ledgerRuleSchema);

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

/** A reply the client reads no field from: any JSON object, so a newer server's extra fields pass. */
export const acknowledgementSchema = z.object({});

/** A one-minute pass for the native model download. */
export const modelDownloadTicketSchema = z.object({ token: z.string() });
