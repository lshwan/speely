import { z } from 'zod';
import {
  jevModel,
  type JevAnswerReader,
  type JevQuestion,
  type JevQuestions,
} from '../../domain/jev-model';
import { seoulDate } from '../../domain/ledger';
import type { FastifyBaseLogger } from 'fastify';
import type { Database } from '../../db/database';
import type { Store } from '../store';
import { ApiError } from '../api-errors';
import { errorNamePattern, type JevFeature } from '../telemetry/log-records';
import { logEvent, silentLogger } from '../telemetry/server-logger';
import { tracedFetch } from '../telemetry/tracing';

type JevAnswer =
  | { type: 'noul'; noul: number }
  | {
      type: 'choice';
      choice: string;
      confidence: number;
      probabilities: Readonly<Record<string, number>>;
    };

/** Every Jev job together: one request is one upstream call, whatever it asks. Sized so a 100-row statement import (≤80 extraction + ≤100 category requests) fits several times a day. */
export const jevAccountDailyRequestLimit = 1500;

/** Bounds provider spend across all accounts per Seoul day. */
export const jevServiceDailyRequestLimit = 30000;

export const jevRequestTimeoutMs = 20000;

type JevPayload = { state: unknown; questions: JevQuestions };

type JevCallOutcome = 'answered' | 'http_error' | 'invalid_response' | 'network_error';

type JevCallDetails = {
  httpStatus?: number;
  responseBytes?: number;
  providerRequestId?: string;
  inputTokens?: number;
  outputTokens?: number;
  errorName?: string;
};

type JevCallFacts = JevCallDetails & {
  latencyMs: number;
  requestBytes: number;
  questionCount: number;
};

type JevCall = {
  payload: JevPayload;
  signal: AbortSignal;
  request: typeof fetch;
  report(outcome: JevCallOutcome, facts: JevCallFacts): void;
};

/**
 * Category calls feed the anonymous categorization log. Their sizes, token counts, batch counts
 * and even the number of per-call lines or spans would re-link its entries to an account.
 */
const anonymousFeatures: ReadonlySet<JevFeature> = new Set(['category']);

type AnonymousJobLog = {
  record: (outcome: JevCallOutcome, details: JevCallDetails) => void;
  finish: () => void;
};

/** One jev.call for a whole anonymous job, with the first failure's status and error class only. */
function anonymousJobLog(logger: FastifyBaseLogger, feature: JevFeature): AnonymousJobLog {
  const startedAt = performance.now();
  const outcomes: { sent: boolean; failure?: { outcome: JevCallOutcome } & JevCallDetails } = {
    sent: false,
  };
  return {
    record: (outcome, { httpStatus, providerRequestId, errorName }) => {
      outcomes.sent = true;
      if (outcome === 'answered' || outcomes.failure) return;
      outcomes.failure = {
        outcome,
        ...(httpStatus === undefined ? {} : { httpStatus }),
        ...(providerRequestId === undefined ? {} : { providerRequestId }),
        ...(errorName === undefined ? {} : { errorName }),
      };
    },
    finish: () => {
      if (!outcomes.sent) return;
      logEvent(logger, {
        event: 'jev.call',
        feature,
        outcome: 'answered',
        ...outcomes.failure,
        latencyMs: Math.round(performance.now() - startedAt),
        model: jevModel,
      });
      outcomes.sent = false;
    },
  };
}

const providerRequestIdFormat = /^[\w.:-]{1,100}$/;

function providerRequestIdOf(response: Response): { providerRequestId?: string } {
  const header = response.headers.get('x-request-id');
  return header && providerRequestIdFormat.test(header) ? { providerRequestId: header } : {};
}

function errorNameOf(error: unknown): string {
  return error instanceof Error && errorNamePattern.test(error.name) ? error.name : 'Error';
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // A non-JSON body fails the contract check like any other malformed answer.
    return undefined;
  }
}

export type JevAnswers = JevAnswerReader & {
  confidence(name: string): number;
  probabilities(name: string): Readonly<Record<string, number>>;
};

/** Requests reserved for one job; finishing it returns what the job did not send. */
export type JevBudget = {
  ask(payload: JevPayload, signal: AbortSignal): Promise<JevAnswers>;
  /** Ends the job: returns unsent requests and writes an anonymous feature's one jev.call. */
  finish(): Promise<void>;
};

export const jevEndpoint = 'https://api.typesafe.ai/v1/systemone';
const probabilityTolerance = 0.02;
const probabilitySchema = z.number().min(0).max(1);

const answerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('noul'), noul: probabilitySchema }).strict(),
  z
    .object({
      type: z.literal('choice'),
      choice: z.string(),
      confidence: probabilitySchema,
      probabilities: z.record(z.string(), probabilitySchema),
    })
    .strict(),
]);

const responseSchema = z
  .object({
    model: z.literal(jevModel),
    answers: z.record(z.string(), answerSchema),
    usage: z
      .object({
        input_tokens: z.number().int().nonnegative(),
        output_tokens: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

/** Raised for any provider or contract failure; callers turn it into their own fixed 503 so no upstream body leaves the server. */
export class JevUpstreamError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'JevUpstreamError';
  }
}

function checkedAnswer(
  name: string,
  question: JevQuestion,
  answer: z.infer<typeof answerSchema> | undefined,
): JevAnswer {
  if (!answer || answer.type !== question.type)
    throw new JevUpstreamError(`answer ${name} is missing or of the wrong type`);
  if (answer.type === 'noul') return { type: 'noul', noul: answer.noul };
  if (question.type !== 'choice') throw new JevUpstreamError(`answer ${name} is of the wrong type`);

  const options = Object.keys(question.criteria),
    probabilities = Object.entries(answer.probabilities),
    sum = probabilities.reduce((total, [, probability]) => total + probability, 0),
    highest = Math.max(...probabilities.map(([, probability]) => probability));

  if (
    probabilities.length !== options.length ||
    probabilities.some(([option]) => !options.includes(option))
  )
    throw new JevUpstreamError(`answer ${name} has unknown options`);

  if (
    !options.includes(answer.choice) ||
    Math.abs(sum - 1) > probabilityTolerance ||
    answer.probabilities[answer.choice] < highest - 1e-6
  )
    throw new JevUpstreamError(`answer ${name} has an invalid distribution`);

  return {
    type: 'choice',
    choice: answer.choice,
    confidence: answer.confidence,
    probabilities: answer.probabilities,
  };
}

/** Moves the account's usage to a reserved, non-account key, so the day's global budget still counts it. */
export async function releaseAccountUsage(database: Database, accountId: string): Promise<void> {
  await database
    .prepare(
      "INSERT INTO category_usage(user_id,day,requests) SELECT 'deleted-accounts',day,requests FROM category_usage WHERE user_id=? ON CONFLICT(user_id,day) DO UPDATE SET requests=category_usage.requests+excluded.requests",
    )
    .run(accountId);
  await database.prepare('DELETE FROM category_usage WHERE user_id=?').run(accountId);
}

/** The server's only path to TypeSafe: per-account and service quotas, the pinned model and strict answer checks. */
export class JevClient {
  private readonly apiKey: string | undefined;
  private readonly request: typeof fetch;
  private readonly tracedRequest: typeof fetch;
  private readonly logger: FastifyBaseLogger;

  constructor(
    private readonly store: Store,
    options: { apiKey: string | undefined; request?: typeof fetch; logger?: FastifyBaseLogger },
  ) {
    this.apiKey = options.apiKey;
    this.request = options.request ?? fetch;
    this.tracedRequest = tracedFetch('jev.request', this.request);
    this.logger = options.logger ?? silentLogger();
  }

  configured(): boolean {
    return Boolean(this.apiKey);
  }

  /** Reserve every request a job may send before the first one goes out, so a quota stop never discards answers already paid for. */
  async reserve(userId: string, requestCount: number, feature: JevFeature): Promise<JevBudget> {
    const key = this.apiKey;
    if (!key) throw new JevUpstreamError('TYPESAFE_API_KEY is not configured');
    if (!Number.isInteger(requestCount) || requestCount < 1)
      throw new JevUpstreamError('request count must be a positive integer');

    const day = seoulDate(new Date());
    await this.take(userId, day, requestCount);
    let remaining = requestCount;
    const anonymousJob = anonymousFeatures.has(feature)
      ? anonymousJobLog(this.logger, feature)
      : undefined;

    return {
      ask: async (payload, signal) => {
        if (remaining < 1) throw new JevUpstreamError('the reserved request budget is spent');
        if (signal.aborted) {
          anonymousJob?.record('network_error', { errorName: errorNameOf(signal.reason) });
          signal.throwIfAborted();
        }
        // Sent requests stay counted even when they fail: the provider may have billed them.
        remaining--;
        const attempt = requestCount - remaining;
        // An anonymous job's calls get no span: a span per call would count its batch.
        if (anonymousJob)
          return this.send(key, {
            payload,
            signal,
            request: this.request,
            report: anonymousJob.record,
          });
        return this.send(key, {
          payload,
          signal,
          request: this.tracedRequest,
          report: (outcome, facts) =>
            logEvent(this.logger, {
              event: 'jev.call',
              feature,
              outcome,
              model: jevModel,
              attempt,
              reservedRequests: requestCount,
              ...facts,
            }),
        });
      },
      finish: async () => {
        anonymousJob?.finish();
        if (remaining < 1) return;
        // Zeroed before the write yields, so a second finish cannot return the same requests.
        const unsent = remaining;
        remaining = 0;
        await this.store.db
          .prepare(
            'UPDATE category_usage SET requests=CASE WHEN requests>?1 THEN requests-?1 ELSE 0 END WHERE user_id=?2 AND day=?3',
          )
          .run(unsent, userId, day);
      },
    };
  }

  private async take(userId: string, day: string, requestCount: number): Promise<void> {
    await this.store.atomic(async () => {
      const total = Number(
        (
          await this.store.db
            .prepare('SELECT COALESCE(SUM(requests),0) AS n FROM category_usage WHERE day=?')
            .get(day)
        )?.n,
      );
      const own = Number(
        (
          await this.store.db
            .prepare('SELECT requests AS n FROM category_usage WHERE day=? AND user_id=?')
            .get(day, userId)
        )?.n ?? 0,
      );

      if (
        total + requestCount > jevServiceDailyRequestLimit ||
        own + requestCount > jevAccountDailyRequestLimit
      )
        throw new ApiError(
          429,
          '오늘의 Jev 사용 한도에 도달했어요. 직접 입력하거나 내일 다시 시도하세요.',
        );

      await this.store.db
        .prepare(
          'INSERT INTO category_usage VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET requests=category_usage.requests+excluded.requests',
        )
        .run(userId, day, requestCount);
      await this.store.db.prepare('DELETE FROM category_usage WHERE day<?').run(day);
    });
  }

  private async send(key: string, call: JevCall): Promise<JevAnswers> {
    const { payload, signal } = call;
    const body = JSON.stringify({
      model: jevModel,
      state: payload.state,
      questions: payload.questions,
    });
    const startedAt = performance.now();
    const logCall = (outcome: JevCallOutcome, details: JevCallDetails = {}) =>
      call.report(outcome, {
        latencyMs: Math.round(performance.now() - startedAt),
        requestBytes: Buffer.byteLength(body),
        questionCount: Object.keys(payload.questions).length,
        ...details,
      });
    let response: Response;

    try {
      response = await call.request(jevEndpoint, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body,
      });
    } catch (error) {
      logCall('network_error', { errorName: errorNameOf(error) });
      throw error;
    }

    const received = {
      httpStatus: response.status,
      ...providerRequestIdOf(response),
    };
    if (!response.ok) {
      logCall('http_error', received);
      throw new JevUpstreamError(`status ${response.status}`);
    }
    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      logCall('network_error', { ...received, errorName: errorNameOf(error) });
      throw error;
    }
    const parsed = responseSchema.safeParse(parsedJson(text));
    if (!parsed.success) {
      logCall('invalid_response', { ...received, responseBytes: Buffer.byteLength(text) });
      throw new JevUpstreamError('response does not match the contract');
    }
    const answers = new Map<string, JevAnswer>();

    try {
      for (const [name, question] of Object.entries(payload.questions))
        answers.set(name, checkedAnswer(name, question, parsed.data.answers[name]));

      if (Object.keys(parsed.data.answers).length !== answers.size)
        throw new JevUpstreamError('response answers unasked questions');
    } catch (error) {
      logCall('invalid_response', { ...received, responseBytes: Buffer.byteLength(text) });
      throw error;
    }
    logCall('answered', {
      ...received,
      responseBytes: Buffer.byteLength(text),
      inputTokens: parsed.data.usage.input_tokens,
      outputTokens: parsed.data.usage.output_tokens,
    });
    return answerReader(answers);
  }
}

function answerReader(answers: ReadonlyMap<string, JevAnswer>): JevAnswers {
  const choice = (name: string) => {
    const answer = answers.get(name);
    if (answer?.type !== 'choice') throw new JevUpstreamError(`answer ${name} is not a choice`);
    return answer;
  };

  return {
    noul(name) {
      const answer = answers.get(name);
      if (answer?.type !== 'noul') throw new JevUpstreamError(`answer ${name} is not a noul`);
      return answer.noul;
    },
    choice: name => choice(name).choice,
    confidence: name => choice(name).confidence,
    probabilities: name => choice(name).probabilities,
  };
}
