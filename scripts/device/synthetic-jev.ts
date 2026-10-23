import { z } from 'zod';
import { jevModel } from '../../domain/jev-model';

/**
 * A stand-in for TypeSafe Jev that device suites put behind the server's own Jev client, so the server, its
 * quotas, answer checks and logs all run while no text leaves the machine. It reads the suite's synthetic data
 * by rule: merchants name their kind (식당, 카페, 커피, 마트, 택시, CAFE, SHOP), amounts end in 원, dates are
 * YYYY-MM-DD or MM/DD and times HH:MM. A ledger-chat question is read for its period, result kind and a category it
 * names; it never names a person, shop or shared category.
 */

/** The placeholder key a server with the synthetic Jev preloaded must carry; it is never a provider key. */
export const syntheticJevKey = 'synthetic-jev-no-provider';

const questionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('noul'), instructions: z.string() }),
  z.object({
    type: z.literal('choice'),
    instructions: z.string(),
    criteria: z.record(z.string(), z.unknown()),
  }),
]);

const jevRequestSchema = z.object({
  model: z.literal(jevModel),
  state: z.unknown(),
  questions: z.record(z.string(), questionSchema),
});

type JevRequest = z.infer<typeof jevRequestSchema>;

type Question = z.infer<typeof questionSchema>;

const segmentStateSchema = z.object({ text: z.string(), segments: z.array(z.string()) });

const merchantStateSchema = z.object({ merchant: z.string() });

const chatStateSchema = z.object({ request: z.string(), today: z.string() });

const chatPeriods: ReadonlyArray<{ pattern: RegExp; period: string }> = Object.freeze([
  { pattern: /이번\s*달|이달/, period: 'this-month' },
  { pattern: /지난\s*달|저번\s*달/, period: 'last-month' },
  { pattern: /이번\s*주/, period: 'this-week' },
]);

const chatKinds: ReadonlyArray<{ pattern: RegExp; kind: string }> = Object.freeze([
  { pattern: /분류별|카테고리별/, kind: 'bars' },
  { pattern: /내역|목록/, kind: 'receipt' },
  { pattern: /날짜별|달력/, kind: 'calendar' },
]);

const chatChoiceDefaults: Readonly<Record<string, string>> = Object.freeze({
  person: 'all',
  role: 'spender',
});

type SegmentField = 'merchant' | 'amount' | 'date' | 'time';

const segmentFieldPatterns: Readonly<Record<SegmentField, RegExp>> = Object.freeze({
  merchant: /식당|카페|커피|마트|택시|CAFE|SHOP/i,
  amount: /^\d[\d,]*원$/,
  date: /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}\/\d{1,2})$/,
  time: /^\d{1,2}:\d{2}$/,
});

const categoryKeywords: ReadonlyArray<{ pattern: RegExp; category: string }> = Object.freeze([
  { pattern: /식당/, category: '식비' },
  { pattern: /카페|커피|CAFE/i, category: '카페' },
  { pattern: /마트/, category: '장보기' },
  { pattern: /택시/, category: '교통' },
  { pattern: /SHOP/i, category: '쇼핑' },
]);

const columnKeywords: Readonly<Record<string, RegExp>> = Object.freeze({
  merchantColumn: /가맹점|이용처|상호/,
  amountColumn: /이용금액|승인금액|^금액$/,
  dateColumn: /이용일|거래일자|^날짜$/,
});

const yes = 0.95;

const no = 0.03;

/** Design requests and texts pass the guard, and a chat question is answerable. */
const fixedNouls: Readonly<Record<string, number>> = Object.freeze({
  diaryDesign: yes,
  otherPurpose: no,
  diaryText: yes,
  answerable: yes,
});

const fixedChoices: Readonly<Record<string, string>> = Object.freeze({
  kind: 'purchase',
  currency: 'KRW',
  installments: '1',
});

const unitSegmentKey = /^unit(\d+)_segment(\d+)_(merchant|amount|date|time)$/;

const unitKey = /^unit(\d+)_(\w+)$/;

function segmentText(request: JevRequest, segmentIndex: number): string {
  const state = segmentStateSchema.parse(request.state);
  return state.segments[segmentIndex]?.replace(/^#\d+ /, '') ?? '';
}

/** The text of one line a unit question names, or the whole text for a single unit. */
function unitText(request: JevRequest, question: Question): string {
  const state = segmentStateSchema.parse(request.state);
  const line = /line \d+ \("(.*?)"\)/.exec(question.instructions);
  return line?.[1] ?? state.text;
}

function linesWithAmounts(text: string): number {
  return text.split('\n').filter(line => /\d[\d,]*원/.test(line)).length;
}

function holdsPayment(text: string): boolean {
  const segments = text.split(/\s+/);
  return (
    segments.some(segment => segmentFieldPatterns.amount.test(segment)) &&
    segments.some(segment => segmentFieldPatterns.merchant.test(segment))
  );
}

function refundOrPurchase(text: string): string {
  return /취소|환불/.test(text) ? 'refund' : 'purchase';
}

function noulAnswer(request: JevRequest, name: string, question: Question): number {
  if (name in fixedNouls) return fixedNouls[name];
  if (name === 'multiplePayments')
    return linesWithAmounts(segmentStateSchema.parse(request.state).text) > 1 ? yes : no;

  const segment = unitSegmentKey.exec(name);
  if (segment) {
    const field = z.enum(['merchant', 'amount', 'date', 'time']).parse(segment[3]);
    return segmentFieldPatterns[field].test(segmentText(request, Number(segment[2]))) ? yes : no;
  }
  if (unitKey.exec(name)?.[2] === 'payment')
    return holdsPayment(unitText(request, question)) ? yes : no;
  return yes;
}

function categoryOf(merchant: string): string {
  return categoryKeywords.find(keyword => keyword.pattern.test(merchant))?.category ?? '기타';
}

function columnOf(name: string, options: readonly string[], request: JevRequest): string {
  const headers = z.object({ headers: z.array(z.string()) }).parse(request.state).headers;
  const match = headers.find(header =>
    columnKeywords[name].test(header.replace(/^\d+: /, '').trim()),
  );
  const column = match?.split(':')[0];
  return column && options.includes(column) ? column : 'none';
}

function chatChoice(question: string, name: string, choices: readonly string[]): string {
  switch (name) {
    case 'period':
      return chatPeriods.find(({ pattern }) => pattern.test(question))?.period ?? 'all';
    case 'kind':
      return chatKinds.find(({ pattern }) => pattern.test(question))?.kind ?? 'total';
    case 'category':
      return choices.find(choice => choice !== 'none' && question.includes(choice)) ?? 'none';
    default:
      return chatChoiceDefaults[name] ?? 'none';
  }
}

function choiceAnswer(options: {
  request: JevRequest;
  name: string;
  question: Question;
  choices: readonly string[];
}): string {
  const { request, name, question, choices } = options;
  const chat = chatStateSchema.safeParse(request.state);
  if (chat.success) return chatChoice(chat.data.request, name, choices);
  if (name === 'category') return categoryOf(merchantStateSchema.parse(request.state).merchant);
  if (name in columnKeywords) return columnOf(name, choices, request);

  const unitField = unitKey.exec(name)?.[2];
  if (unitField === 'kind') return refundOrPurchase(unitText(request, question));
  if (unitField === 'issuer') return choices[0];
  if (unitField && unitField in fixedChoices) return fixedChoices[unitField];
  return choices.find(choice => choice !== 'none') ?? choices[0];
}

function answerTo(request: JevRequest, name: string, question: Question) {
  if (question.type === 'noul') return { type: 'noul', noul: noulAnswer(request, name, question) };

  const options = Object.keys(question.criteria);
  const choice = choiceAnswer({ request, name, question, choices: options });
  if (!options.includes(choice))
    throw new Error(`synthetic Jev chose ${choice}, which question ${name} does not offer`);
  return {
    type: 'choice',
    choice,
    confidence: yes,
    probabilities: Object.fromEntries(options.map(option => [option, option === choice ? 1 : 0])),
  };
}

/** The JSON body TypeSafe would return for a Jev request body, answered by the rules above. */
export function syntheticJevResponse(requestBody: string): string {
  const request = jevRequestSchema.parse(JSON.parse(requestBody));
  const answers = Object.fromEntries(
    Object.entries(request.questions).map(([name, question]) => [
      name,
      answerTo(request, name, question),
    ]),
  );
  return JSON.stringify({
    model: jevModel,
    answers,
    usage: { input_tokens: Buffer.byteLength(requestBody), output_tokens: 1 },
  });
}
