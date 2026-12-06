import { z } from 'zod';
import { transactionSaveLimit } from '../../domain/contracts';
import { categoryConsentVersion } from '../../domain/jev-category';
import { patternConsentVersion } from '../../domain/account-contracts';
import {
  designTextLimit,
  designTextSources,
  requestEchoKinds,
} from '../../domain/jev-design-guard';

/** Every field a log line may carry. Values are ids, counts, durations and fixed enums only, so no card text, amount, name, email, token or body can match. */
const accountId = z.uuid();

const ledgerId = z.uuid();

const count = z.number().int().nonnegative();

const durationMs = z.number().int().nonnegative();

const httpStatus = z.number().int().min(100).max(599);

const sizeBytes = count;

const ids = z.array(z.uuid()).max(transactionSaveLimit);

/** An opaque identifier minted by a provider (Jev request id, Resend message id). */
const providerId = z.string().regex(/^[\w.:-]{1,100}$/);

/** A fixed, code-defined user message (ApiError text), never one built from input. */
const fixedMessage = z.string().max(200);

const consentVersion = z.enum([patternConsentVersion, categoryConsentVersion]);

/** An error class name such as `TypeError` or `JevUpstreamError`; never a message. */
export const errorNamePattern = /^[A-Za-z][\w.]{0,59}$/;

const errorName = z.string().regex(errorNamePattern);

/** A zod issue's location: field names and indexes only; record keys from input become `*`. */
const issuePath = z.array(z.string().regex(/^[A-Za-z_]\w{0,40}$|^\d{1,5}$|^\*$/)).max(10);

/** A route template such as `/api/groups/:groupId/transactions`, never a concrete path. */
const routePattern = z
  .string()
  .max(200)
  .regex(/^(\/[\w:*.-]*)+$|^unmatched$/);

export const jevFeatures = ['extraction', 'columns', 'category', 'chat', 'design'] as const;

export type JevFeature = (typeof jevFeatures)[number];

export const inviteRefusalReasons = [
  'unknown',
  'used',
  'cancelled',
  'expired',
  'own_invite',
  'already_member',
] as const;

export type InviteRefusalReason = (typeof inviteRefusalReasons)[number];

const designReviewOutcomes = ['no_new_text', 'allowed', 'refused'] as const;

export type DesignReviewOutcome = (typeof designReviewOutcomes)[number];

/** One text a design review was sent: the document part it came from, its size and whether it copies the request. */
const designTextShapeSchema = z
  .object({
    source: z.enum(designTextSources).optional(),
    sizeBytes,
    requestEcho: z.enum(requestEchoKinds),
  })
  .strict();

export type DesignTextShape = z.infer<typeof designTextShapeSchema>;

const deviceErasureKeyOutcomes = ['linked', 'already_linked'] as const;

export type DeviceErasureKeyOutcome = (typeof deviceErasureKeyOutcomes)[number];

const recoveryRequestOutcomes = ['mail_queued', 'cooldown', 'not_eligible', 'mail_busy'] as const;

export type RecoveryRequestOutcome = (typeof recoveryRequestOutcomes)[number];

const event = <Name extends string, Shape extends z.ZodRawShape>(name: Name, shape: Shape) =>
  z.object({ event: z.literal(name), ...shape }).strict();

const businessEventSchema = z.discriminatedUnion('event', [
  event('account.registered', { accountId }),
  event('account.verification_requested', { accountId }),
  event('account.verified', { accountId }),
  event('account.signed_in', { accountId }),
  event('account.sign_in_refused', {
    reason: z.enum(['credentials', 'invalid_input', 'rate_limited']),
  }),
  event('account.recovery_requested', { outcome: z.enum(recoveryRequestOutcomes) }),
  event('account.password_reset', {}),
  event('account.password_changed', { accountId }),
  event('account.signed_out', { accountId }),
  event('account.deleted', { accountId }),
  event('account.device_erasure_key_linked', {
    accountId,
    outcome: z.enum(deviceErasureKeyOutcomes),
  }),
  event('consent.withdrawn', { accountId, consentVersion }),
  event('consent.granted', { accountId, consentVersion }),
  event('consent.already_granted', { accountId, consentVersion }),
  event('ledger.created', { accountId, ledgerId }),
  event('ledger.member_joined', { accountId, ledgerId }),
  event('ledger.join_refused', { accountId, reason: z.enum(inviteRefusalReasons) }),
  event('ledger.member_left', { accountId, ledgerId }),
  event('ledger.invite_created', { accountId, ledgerId }),
  event('ledger.invite_revoked', { accountId, ledgerId }),
  event('ledger.category_added', { accountId, ledgerId, categoryId: z.uuid() }),
  event('ledger.category_updated', { accountId, ledgerId, categoryId: z.uuid() }),
  event('rule.added', { accountId, ledgerId, ruleId: z.uuid() }),
  event('rule.deleted', { accountId, ledgerId, ruleId: z.uuid() }),
  event('design.reviewed', {
    accountId,
    ledgerId,
    outcome: z.enum(designReviewOutcomes),
    textCount: count,
    textShapes: z.array(designTextShapeSchema).max(designTextLimit),
  }),
  event('dashboard.saved', { accountId, ledgerId, dashboardId: z.uuid(), revision: count }),
  event('transactions.saved', {
    accountId,
    ledgerId,
    rowCount: count,
    savedCount: count,
    duplicateCount: count,
    resolutionCount: count,
    savedTransactionIds: ids,
    duplicateTransactionIds: ids,
  }),
  event('transaction.updated', {
    accountId,
    ledgerId,
    transactionId: z.uuid(),
    change: z.enum(['category', 'people', 'hidden', 'shown']),
    revision: count,
  }),
  event('jev.call', {
    feature: z.enum(jevFeatures),
    outcome: z.enum(['answered', 'http_error', 'invalid_response', 'network_error']),
    httpStatus: httpStatus.optional(),
    latencyMs: durationMs,
    model: z.string().regex(/^[\w.-]{1,60}$/),
    attempt: count.optional(),
    reservedRequests: count.optional(),
    questionCount: count.optional(),
    requestBytes: sizeBytes.optional(),
    responseBytes: sizeBytes.optional(),
    providerRequestId: providerId.optional(),
    inputTokens: count.optional(),
    outputTokens: count.optional(),
    errorName: errorName.optional(),
  }),
  event('mail.sent', {
    template: z.enum(['verify', 'recover']),
    outcome: z.enum(['accepted', 'rejected', 'network_error']),
    provider: z.literal('resend'),
    httpStatus: httpStatus.optional(),
    latencyMs: durationMs,
    requestBytes: sizeBytes,
    providerMessageId: providerId.optional(),
  }),
  event('model.download', {
    accountId,
    outcome: z.enum(['completed', 'partial', 'not_modified', 'refused', 'interrupted']),
    httpStatus,
    fileBytes: sizeBytes,
  }),
  event('model.ticket_issued', { accountId }),
  event('rate_limit.hit', {
    route: routePattern,
    bucket: z.enum(['account', 'address']),
  }),
  event('request.invalid', {
    issues: z
      .array(z.object({ path: issuePath, code: z.string().regex(/^\w{1,40}$/) }).strict())
      .max(20),
    issueCount: count,
  }),
  event('request.refused', {
    status: httpStatus,
    errorName,
    userMessage: fixedMessage,
  }),
  event('privacy_log.delivered', { entryCount: count }),
  event('privacy_log.delivery_failed', { code: z.string().regex(/^[A-Z0-9_]{1,40}$|^unknown$/) }),
  event('server.listening', { port: z.number().int().min(0).max(65535) }),
  event('database.connection_lost', {
    errorName,
    sqlState: z
      .string()
      .regex(/^[0-9A-Z]{5}$/)
      .optional(),
  }),
  event('server.started', {
    production: z.boolean(),
    database: z.enum(['sqlite', 'postgres']),
    schemaVersion: count,
    logLevel: z.string().regex(/^[a-z]{1,10}$/),
    traceSampleRatio: z.number().min(0).max(1),
    traceExport: z.boolean(),
    categorizationLog: z.boolean(),
    trustedProxyCount: count,
    configuredOriginCount: count,
    mailConfigured: z.boolean(),
    mailDailyLimit: count,
    jevConfigured: z.boolean(),
    privacyLogConfigured: z.boolean(),
    staticWeb: z.boolean(),
    modelMonthlyBytes: sizeBytes,
    modelUserMonthlyBytes: sizeBytes,
  }),
  event('process.health', {
    rssBytes: sizeBytes,
    heapUsedBytes: sizeBytes,
    heapTotalBytes: sizeBytes,
    externalBytes: sizeBytes,
    eventLoopDelayP50Ms: z.number().nonnegative(),
    eventLoopDelayP99Ms: z.number().nonnegative(),
    eventLoopDelayMaxMs: z.number().nonnegative(),
    activeResourceCount: count,
    databaseBytes: sizeBytes.optional(),
    walBytes: sizeBytes.optional(),
  }),
  event('server.stopping', {}),
]);

export type BusinessEvent = z.infer<typeof businessEventSchema>;

export const requestRecordSchema = event('http.request', {
  method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'OTHER']),
  route: routePattern,
  status: httpStatus,
  latencyMs: durationMs,
  requestBytes: sizeBytes.optional(),
  responseBytes: sizeBytes.optional(),
  contentType: z
    .string()
    .regex(/^[a-z]+\/[\w.+-]{1,60}$/)
    .optional(),
  httpVersion: z.enum(['1.0', '1.1', '2.0', '3.0']).optional(),
  client: z
    .object({
      kind: z.enum(['web', 'android', 'ios', 'unknown']),
      version: z
        .string()
        .regex(/^\d{1,4}(\.\d{1,4}){0,3}(-[\w.]{1,20})?$/)
        .optional(),
    })
    .strict(),
  userAgentFamily: z.enum([
    'chrome',
    'edge',
    'firefox',
    'safari',
    'samsung',
    'android-webview',
    'ios-webview',
    'curl',
    'google-health-check',
    'other',
    'none',
  ]),
  acceptLanguage: z
    .string()
    .regex(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/)
    .optional(),
  hasSessionCookie: z.boolean(),
  hasCsrfToken: z.boolean(),
  rateLimit: z.object({ limit: count, remaining: count }).strict().optional(),
  aborted: z.literal(true).optional(),
  accountId: accountId.optional(),
  sessionAgeSeconds: count.optional(),
  ledgerId: ledgerId.optional(),
});

export type RequestRecord = z.infer<typeof requestRecordSchema>;

/** `stack` is redacted by the logger before it is written; error messages are not trusted to be free of identifiers. */
const errorRecordSchema = event('server.error', {
  errorName,
  errorCode: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]{0,59}$/)
    .optional(),
  stack: z.string().max(8000),
  route: routePattern.optional(),
});

export type ErrorRecord = z.infer<typeof errorRecordSchema>;

export const logRecordSchema = z.union([
  businessEventSchema,
  requestRecordSchema,
  errorRecordSchema,
]);
