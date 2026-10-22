import { vi } from 'vitest';
import { z } from 'zod';
import { jevModel } from '../../domain/jev-model';

const sentSchema = z.object({
  model: z.string(),
  state: z.unknown(),
  questions: z.record(
    z.string(),
    z.object({
      type: z.enum(['noul', 'choice']),
      instructions: z.string(),
      criteria: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
});

export type SentJevRequest = z.infer<typeof sentSchema>;

export type JevDoubleAnswer = (
  name: string,
  options: readonly string[],
  request: SentJevRequest,
) => string | number;

/** The response body a synthetic Jev returns to a sent request: `answer` returns the choice for a choice question and the probability for a noul. */
export function answeredJevBody(sentBody: string, answer: JevDoubleAnswer): string {
  const sent = sentSchema.parse(JSON.parse(sentBody));

  const answers = Object.fromEntries(
    Object.entries(sent.questions).map(([name, question]) => {
      const options = Object.keys(question.criteria ?? {});
      const picked = answer(name, options, sent);
      if (question.type === 'noul') return [name, { type: 'noul', noul: Number(picked) }];

      const choice = String(picked);
      return [
        name,
        {
          type: 'choice',
          choice,
          confidence: 0.9,
          probabilities: Object.fromEntries(
            options.map(option => [option, option === choice ? 1 : 0]),
          ),
        },
      ];
    }),
  );

  return JSON.stringify({
    model: jevModel,
    answers,
    usage: { input_tokens: 1000, output_tokens: 10 },
  });
}

/** A synthetic Jev fetch answering through `answeredJevBody`. */
export function jevDouble(answer: JevDoubleAnswer) {
  return vi.fn<typeof fetch>(async (_url, init) => {
    if (typeof init?.body !== 'string') throw new Error('Jev request body must be a JSON string');
    return new Response(answeredJevBody(init.body, answer));
  });
}

const chatDefaults: Readonly<Record<string, string | number>> = Object.freeze({
  answerable: 0.9,
  period: 'all',
  kind: 'total',
  person: 'all',
  role: 'spender',
});

/** A synthetic Jev for ledger chat: unnamed questions answer the defaults, optional filters answer none. */
export function chatJevDouble(
  choices: Readonly<Record<string, string | number>> = {},
  beforeAnswer?: () => Promise<void>,
) {
  const answer = jevDouble(name => choices[name] ?? chatDefaults[name] ?? 'none');

  return vi.fn<typeof fetch>(async (url, init) => {
    await beforeAnswer?.();
    return answer(url, init);
  });
}
