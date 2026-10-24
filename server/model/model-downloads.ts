import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { ServerResponse } from 'node:http';
import staticFiles from '@fastify/static';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store } from '../store';
import { ApiError } from '../api-errors';
import { hash } from '../hashing';
import { findActiveSession, sessionCookieName, sessionTokenHash } from '../auth/sessions';
import { logEvent } from '../telemetry/server-logger';
import { setSpanFields, traceAsyncStep } from '../telemetry/tracing';
import type { Database } from '../../db/database';

/** Where the server finds the device model, relative to its working directory. */
export const modelDirectory = '.models';

export const modelFileName = 'hf_Qwen_Qwen3-0.6B.Q8_0.gguf';

const defaultModelMonthlyBytes = 100 * 1024 ** 3;

const defaultModelUserMonthlyBytes = 5 * 1024 ** 3;

export function modelMonthlyLimit(raw: string | undefined) {
  return parseLimit(raw, defaultModelMonthlyBytes, 'SPEELY_MODEL_MONTHLY_BYTES');
}

export function modelUserMonthlyLimit(raw: string | undefined) {
  return parseLimit(raw, defaultModelUserMonthlyBytes, 'SPEELY_MODEL_USER_MONTHLY_BYTES');
}

function parseLimit(raw: string | undefined, fallback: number, name: string) {
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a nonnegative integer.`);
  const limit = Number(raw);
  if (!Number.isSafeInteger(limit) || limit > 1024 ** 5)
    throw new Error('Invalid model monthly byte limit.');
  return limit;
}

export type ReservationOptions = {
  readonly now?: Date;
  readonly reauthorize?: () => Promise<void>;
};

export class ModelDownloadBudget {
  private constructor(
    private store: Store,
    readonly limit: number,
    readonly userLimit: number,
  ) {}

  static async create(
    store: Store,
    limit: number,
    userLimit = defaultModelUserMonthlyBytes,
  ): Promise<ModelDownloadBudget> {
    for (const value of [limit, userLimit])
      if (!Number.isSafeInteger(value) || value < 0 || value > 1024 ** 5)
        throw new Error('Invalid download budget.');

    await createModelDownloadUsageTables(store.db);
    return new ModelDownloadBudget(store, limit, userLimit);
  }

  /** Charges the bytes to this month; `reauthorize` throws when the caller's session ended before the charge. */
  reserve(userId: string, bytes: number, options: ReservationOptions = {}) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new Error('Invalid model size.');
    const { now = new Date(), reauthorize = async () => {} } = options;
    const month = now.toISOString().slice(0, 7);

    return this.store.atomic(async () => {
      await reauthorize();
      const used = Number(
        (
          await this.store.db
            .prepare('SELECT reserved_bytes FROM model_download_usage WHERE month=?')
            .get(month)
        )?.reserved_bytes ?? 0,
      );
      if (bytes > this.limit - used)
        throw new ApiError(
          429,
          '이번 달 모델 다운로드 한도에 도달했어요. 이미 받은 모델은 계속 사용할 수 있습니다.',
        );
      const userUsed = Number(
        (
          await this.store.db
            .prepare(
              'SELECT reserved_bytes FROM model_download_user_usage WHERE user_id=? AND month=?',
            )
            .get(userId, month)
        )?.reserved_bytes ?? 0,
      );
      if (bytes > this.userLimit - userUsed)
        throw new ApiError(
          429,
          '이번 달 내 계정의 모델 다운로드 한도에 도달했어요. 이미 받은 모델은 계속 사용할 수 있습니다.',
        );
      await this.store.db
        .prepare(
          'INSERT INTO model_download_user_usage VALUES(?,?,?,1) ON CONFLICT(user_id,month) DO UPDATE SET reserved_bytes=model_download_user_usage.reserved_bytes+excluded.reserved_bytes,requests=model_download_user_usage.requests+1',
        )
        .run(userId, month, bytes);
      await this.store.db
        .prepare(
          'INSERT INTO model_download_usage VALUES(?,?,1) ON CONFLICT(month) DO UPDATE SET reserved_bytes=model_download_usage.reserved_bytes+excluded.reserved_bytes,requests=model_download_usage.requests+1',
        )
        .run(month, bytes);
      return { month, reservedBytes: used + bytes };
    });
  }
}

type DownloadOutcome = 'completed' | 'partial' | 'not_modified' | 'refused' | 'interrupted';

/** What a closed response delivered: the whole file, a range, a cache confirmation, an error, or less than it promised. */
function downloadOutcomeOf(response: ServerResponse, finished: boolean): DownloadOutcome {
  if (!finished) return 'interrupted';
  if (response.statusCode >= 400) return 'refused';
  if (response.statusCode === 206) return 'partial';
  if (response.statusCode === 304) return 'not_modified';
  return 'completed';
}

/** Spans the file stream until the connection closes and logs the status and what it delivered. */
async function traceModelDownload(
  logger: FastifyBaseLogger,
  response: ServerResponse,
  download: { accountId: string; fileBytes: number },
): Promise<void> {
  const outcome = await traceAsyncStep('model.download_stream', async span => {
    const closedOutcome = await new Promise<DownloadOutcome>(resolveClose => {
      const finish = { finished: false };
      response.once('finish', () => {
        finish.finished = true;
      });
      response.once('close', () =>
        resolveClose(downloadOutcomeOf(response, finish.finished || response.writableFinished)),
      );
    });
    setSpanFields(span, {
      'speely.outcome': closedOutcome,
      'speely.size_bytes': download.fileBytes,
    });
    return closedOutcome;
  });
  logEvent(logger, {
    event: 'model.download',
    outcome,
    httpStatus: response.statusCode,
    ...download,
  });
}

export async function registerModelDownloads(
  app: FastifyInstance,
  store: Store,
  options: { root: string; monthlyBytes?: number; userMonthlyBytes?: number },
) {
  const root = resolve(options.root);
  const budget = await ModelDownloadBudget.create(
    store,
    options.monthlyBytes ?? defaultModelMonthlyBytes,
    options.userMonthlyBytes ?? defaultModelUserMonthlyBytes,
  );

  // Session-bound and budgeted: keep the app-wide no-store, never send's default `public`.
  // Its missing-root warning is free text: the logger would make it log.rejected on every start.
  await app.register(staticFiles, {
    root,
    serve: false,
    cacheControl: false,
    suppressWarning: true,
  });
  // In-memory, session-bound grants disappear on restart. Never put them in URLs.
  const tickets = new Map<string, { session: string; expires: number }>();

  const prune = () => {
    for (const [key, value] of tickets) if (value.expires <= Date.now()) tickets.delete(key);
  };

  app.post(
    '/api/model-download-ticket',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async req => {
      prune();
      const cookie = req.cookies[sessionCookieName];
      if (!cookie) throw new ApiError(401, '로그인이 필요합니다.');
      const session = sessionTokenHash(cookie);

      for (const [key, value] of tickets) if (value.session === session) tickets.delete(key);

      if (tickets.size >= 1024) throw new ApiError(503, '잠시 후 모델 설치를 다시 시도하세요.');
      const token = randomBytes(32).toString('base64url');
      tickets.set(hash(token), { session, expires: Date.now() + 60000 });
      logEvent(req.log, { event: 'model.ticket_issued', accountId: req.userId });
      return { token, expiresInSeconds: 60 };
    },
  );

  app.get('/models/extractor.gguf', async (req, reply) => {
    prune();
    const header = req.headers['x-speely-download-token'];
    const ticketKey = typeof header === 'string' ? hash(header) : undefined;
    const ticket = ticketKey ? tickets.get(ticketKey) : undefined;
    // Spent before the session lookup yields, so two concurrent GETs cannot share one ticket.
    if (req.method !== 'HEAD' && ticketKey) tickets.delete(ticketKey);
    const session =
      ticket?.session ??
      (header === undefined && req.cookies[sessionCookieName]
        ? sessionTokenHash(req.cookies[sessionCookieName])
        : undefined);
    const authenticated = session ? await findActiveSession(store.db, session) : undefined;
    if (!authenticated) throw new ApiError(401, '모델을 받으려면 다시 로그인하세요.');
    if (req.headers['sec-fetch-site'] === 'cross-site')
      throw new ApiError(403, '허용되지 않은 다운로드 요청입니다.');
    let bytes: number;

    try {
      const file = await stat(resolve(root, modelFileName));
      if (!file.isFile()) throw new Error();
      bytes = file.size;
    } catch {
      return reply.code(503).send({ error: '로컬 모델 파일을 준비 중입니다.' });
    }

    // File I/O yields to logout, expiry and account deletion. Authorize again
    // before charging a budget or starting the response, including HEAD.
    const reauthorize = async () => {
      const current = session ? await findActiveSession(store.db, session) : undefined;
      if (!current || current.userId !== authenticated.userId)
        throw new ApiError(401, '모델을 받으려면 다시 로그인하세요.');
    };
    await reauthorize();

    // Reserve the entire artifact before sending. Range, interrupted and conditional
    // GETs are charged conservatively too: parallel clients cannot overspend.
    if (req.method !== 'HEAD') {
      const now = new Date();

      try {
        // Checked again inside the charge's transaction: the session may end while it waits.
        await budget.reserve(authenticated.userId, bytes, { now, reauthorize });
      } catch (error) {
        if (error instanceof ApiError && error.statusCode === 429) {
          const reset = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
          reply.header('Retry-After', Math.max(1, Math.ceil((reset - now.getTime()) / 1000)));
        }

        throw error;
      }
    }

    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    // Settles when the connection closes, after this handler has returned the stream.
    if (req.method !== 'HEAD')
      void traceModelDownload(req.log, reply.raw, {
        accountId: authenticated.userId,
        fileBytes: bytes,
      });
    return reply.sendFile(modelFileName);
  });
}

export async function createModelDownloadUsageTables(database: Database): Promise<void> {
  await database.exec(
    'CREATE TABLE IF NOT EXISTS model_download_usage(month TEXT PRIMARY KEY,reserved_bytes BIGINT NOT NULL CHECK(reserved_bytes>=0),requests BIGINT NOT NULL CHECK(requests>=0))',
  );
  await database.exec(
    'CREATE TABLE IF NOT EXISTS model_download_user_usage(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,month TEXT NOT NULL,reserved_bytes BIGINT NOT NULL CHECK(reserved_bytes>=0),requests BIGINT NOT NULL CHECK(requests>=0),PRIMARY KEY(user_id,month))',
  );
}
