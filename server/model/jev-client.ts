import { z } from 'zod';
import {
  jevModel,
  type JevAnswerReader,
  type JevQuestion,
  type JevQuestions,
} from '../../domain/jev-model';
import { seoulDate } from '../../domain/ledger';
import type { Store } from '../store';
import { ApiError } from '../api-errors';

type JevAnswer =
  { type: 'noul'; noul: number } | { type: 'choice'; choice: string; confidence: number };

/** Every Jev job together: one request is one upstream call, whatever it asks. Sized so a 100-row statement import (≤80 extraction + ≤100 category requests) fits several times a day. */
export const jevAccountDailyRequestLimit = 1500;

/** Bounds provider spend across all accounts per Seoul day. */
export const jevServiceDailyRequestLimit = 30000;

export const jevRequestTimeoutMs = 20000;

type JevPayload = { state: unknown; questions: JevQuestions };

export type JevAnswers = JevAnswerReader & { confidence(name: string): number };

/** Requests reserved for one job; return what the job did not send. */
export type JevBudget = {
  ask(payload: JevPayload, signal: AbortSignal): Promise<JevAnswers>;
  returnUnused(): void;
};

const jevEndpoint = 'https://api.typesafe.ai/v1/systemone';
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

  return { type: 'choice', choice: answer.choice, confidence: answer.confidence };
}

/** The server's only path to TypeSafe: per-account and service quotas, the pinned model and strict answer checks. */
export class JevClient {
  constructor(
    private readonly store: Store,
    private readonly request: typeof fetch = fetch,
  ) {}

  configured(): boolean {
    return Boolean(process.env.TYPESAFE_API_KEY);
  }

  /** Reserve every request a job may send before the first one goes out, so a quota stop never discards answers already paid for. */
  reserve(userId: string, requestCount: number): JevBudget {
    const key = process.env.TYPESAFE_API_KEY;
    if (!key) throw new JevUpstreamError('TYPESAFE_API_KEY is not configured');
    if (!Number.isInteger(requestCount) || requestCount < 1)
      throw new JevUpstreamError('request count must be a positive integer');

    const day = seoulDate(new Date());
    this.take(userId, day, requestCount);
    let remaining = requestCount;

    return {
      ask: async (payload, signal) => {
        if (remaining < 1) throw new JevUpstreamError('the reserved request budget is spent');
        signal.throwIfAborted();
        // Sent requests stay counted even when they fail: the provider may have billed them.
        remaining--;
        return this.send(key, payload, signal);
      },
      returnUnused: () => {
        if (remaining < 1) return;
        this.store.db
          .prepare('UPDATE category_usage SET requests=MAX(requests-?,0) WHERE user_id=? AND day=?')
          .run(remaining, userId, day);
        remaining = 0;
      },
    };
  }

  private take(userId: string, day: string, requestCount: number): void {
    this.store.atomic(() => {
      const total = Number(
        this.store.db
          .prepare('SELECT COALESCE(SUM(requests),0) AS n FROM category_usage WHERE day=?')
          .get(day)?.n,
      );
      const own = Number(
        this.store.db
          .prepare('SELECT requests AS n FROM category_usage WHERE day=? AND user_id=?')
          .get(day, userId)?.n ?? 0,
      );

      if (
        total + requestCount > jevServiceDailyRequestLimit ||
        own + requestCount > jevAccountDailyRequestLimit
      )
        throw new ApiError(
          429,
          '오늘의 Jev 사용 한도에 도달했어요. 직접 입력하거나 내일 다시 시도하세요.',
        );

      this.store.db
        .prepare(
          'INSERT INTO category_usage VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET requests=requests+excluded.requests',
        )
        .run(userId, day, requestCount);
      this.store.db.prepare('DELETE FROM category_usage WHERE day<?').run(day);
    });
  }

  private async send(key: string, payload: JevPayload, signal: AbortSignal): Promise<JevAnswers> {
    const response = await this.request(jevEndpoint, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: jevModel, state: payload.state, questions: payload.questions }),
    });

    if (!response.ok) throw new JevUpstreamError(`status ${response.status}`);
    const parsed = responseSchema.safeParse(await response.json());
    if (!parsed.success) throw new JevUpstreamError('response does not match the contract');

    const answers = new Map<string, JevAnswer>();

    for (const [name, question] of Object.entries(payload.questions))
      answers.set(name, checkedAnswer(name, question, parsed.data.answers[name]));

    if (Object.keys(parsed.data.answers).length !== answers.size)
      throw new JevUpstreamError('response answers unasked questions');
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
  };
}
