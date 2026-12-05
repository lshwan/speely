// Drives every Jev-bound route of the server as production runs it and checks each request that
// leaves for Jev. Set SPEELY_JEV_EGRESS_IMAGE=<built image> to check a production image instead.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { jevModel } from '../../domain/jev-model';
import { categoryConsentVersion } from '../../domain/jev-category';
import { seoulDate } from '../../domain/ledger';
import { jevEndpoint } from '../../server/model/jev-client';
import { jevFeatures, type JevFeature } from '../../server/telemetry/log-records';
import type { SentJevRequest } from './jev-double';
import {
  registerAccount,
  startEntryPointServer,
  startImageServer,
  startJevRecorder,
  type ApiSession,
  type JevRecorder,
  type RecordedEgress,
  type ServerUnderTest,
} from './jev-egress-server';

const productionImage = process.env.SPEELY_JEV_EGRESS_IMAGE;

const startupTimeoutMs = 120000;

const allowedOrigin = 'https://egress.speely.test';

const jevKey = `synthetic-egress-key-${randomUUID()}`;

/** Identifiers `redactIdentifiers` must replace, each with the placeholder it becomes. */
const identifiers = {
  mobile: { raw: '010-2345-6789', placeholder: '[전화번호]' },
  mobileDigits: { raw: '01087654321', placeholder: '[전화번호]' },
  residentNumber: { raw: '900101-1234567', placeholder: '[식별번호]' },
  card: { raw: '5412-7512-3412-3456', placeholder: '[카드번호]' },
  cardDigits: { raw: '4518420012345678', placeholder: '[카드번호]' },
  email: { raw: 'synthetic.holder@example.test', placeholder: '[이메일]' },
  account: { raw: '110-482-917365', placeholder: '[계좌번호]' },
} as const;

/** Household facts that live only in the ledger: no request the user typed names them. */
const household = {
  ownerName: '강하늘',
  memberName: '봉서윤',
  ownerEmail: `egress-owner-${randomUUID()}@example.test`,
  memberEmail: `egress-member-${randomUUID()}@example.test`,
  groupCategory: '비밀정원모임',
  merchants: ['은밀한정원식당', '봉서윤꽃집'],
  amounts: [73519, 268431],
} as const;

/** Every string that must never appear in anything sent to Jev, in every spelling it could take. */
const forbiddenTexts: readonly string[] = [
  ...Object.values(identifiers).flatMap(({ raw }) => [raw, raw.replace(/\D/g, '')]),
  household.ownerName,
  household.memberName,
  household.ownerEmail,
  household.memberEmail,
  household.groupCategory,
  ...household.merchants,
  ...household.amounts.flatMap(amount => [String(amount), amount.toLocaleString('ko-KR')]),
].filter(text => text.length > 0);

/** Data shapes that must never reach Jev: ids, source keys, instants. */
const forbiddenPatterns: readonly RegExp[] = [
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
  /[0-9a-f]{64}/i,
  /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/,
  /\b1\d{12}\b/,
];

const criterionSchema = z.union([
  z.string(),
  z.null(),
  z
    .object({
      what: z.string(),
      not_for: z.string().optional(),
      examples: z.array(z.string()),
    })
    .strict(),
]);

const questionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('noul'), instructions: z.string() }).strict(),
  z
    .object({
      type: z.literal('choice'),
      instructions: z.string(),
      criteria: z.record(z.string(), criterionSchema),
    })
    .strict(),
]);

const sentBodySchema = z
  .object({
    model: z.literal(jevModel),
    state: z.unknown(),
    questions: z.record(z.string(), questionSchema),
  })
  .strict();

const extractionStateSchema = z
  .object({ text: z.string(), segments: z.array(z.string()) })
  .strict();

/** Headers fetch adds on its own, plus the two Jev's contract needs; anything else is new egress. */
const allowedHeaderNames: ReadonlySet<string> = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'authorization',
  'connection',
  'content-length',
  'content-type',
  'host',
  'sec-fetch-mode',
  'traceparent',
  'transfer-encoding',
  'user-agent',
  'x-egress-original-url',
]);

type EgressStep = {
  feature: JevFeature;
  name: string;
  /** The whole state each request may carry, values included. */
  stateSchema: z.ZodType;
  /** Every question name sent must fully match one of these. */
  allowedQuestions: readonly RegExp[];
  /** Each must match at least one question name across the step's requests. */
  requiredQuestions: readonly RegExp[];
  minimumRequests: number;
  placeholders: readonly string[];
  send: (context: { owner: ApiSession; groupId: string }) => Promise<Response>;
};

const exactNames = (...names: string[]) => names.map(name => new RegExp(`^${name}$`));

const extractionQuestions = [
  ...exactNames('multiplePayments'),
  /^unit\d+_(payment|kind|installments|currency|issuer)$/,
  /^unit\d+_segment\d+_(merchant|amount|date|time)$/,
  /^row\d+_(amount|date)_piece$/,
];

const placeholdersOf = (...names: (keyof typeof identifiers)[]) => [
  ...new Set(names.map(name => identifiers[name].placeholder)),
];

const { mobile, mobileDigits, residentNumber, card, cardDigits, email, account } = identifiers;

const steps: readonly EgressStep[] = [
  {
    feature: 'extraction',
    name: 'a pasted card message',
    stateSchema: extractionStateSchema,
    allowedQuestions: extractionQuestions,
    requiredQuestions: [...exactNames('multiplePayments', 'unit0_payment', 'unit0_issuer')],
    minimumRequests: 1,
    placeholders: placeholdersOf('card', 'mobile', 'email', 'account'),
    send: ({ owner }) =>
      owner.post('/extraction/read', {
        text: `[Web발신] 신한카드(${card.raw}) 승인 12,800원 10/21 12:34 스타벅스 문의 ${mobile.raw} ${email.raw} 입금계좌 ${account.raw}`,
      }),
  },
  {
    feature: 'extraction',
    name: 'a pasted statement read line by line, then a span choice',
    stateSchema: extractionStateSchema,
    allowedQuestions: extractionQuestions,
    requiredQuestions: [
      ...exactNames('multiplePayments', 'unit2_payment'),
      /^unit\d+_segment\d+_amount$/,
      /^row\d+_amount_piece$/,
    ],
    minimumRequests: 3,
    placeholders: placeholdersOf('cardDigits', 'residentNumber', 'mobileDigits'),
    send: ({ owner }) =>
      owner.post('/extraction/read', {
        text: [
          `카드 ${cardDigits.raw} 본인확인 ${residentNumber.raw}`,
          '2026-10-20 GS25 4,500원',
          `2026-10-21 배달의민족 23,000원(일시불)10/21 연락처 ${mobileDigits.raw}`,
        ].join('\n'),
      }),
  },
  {
    feature: 'columns',
    name: 'table column headers',
    stateSchema: z.object({ headers: z.array(z.string()) }).strict(),
    allowedQuestions: exactNames('merchantColumn', 'amountColumn', 'dateColumn'),
    requiredQuestions: exactNames('merchantColumn', 'amountColumn', 'dateColumn'),
    minimumRequests: 1,
    placeholders: placeholdersOf('card', 'mobile'),
    send: ({ owner }) =>
      owner.post('/extraction/columns', {
        headers: ['이용일자', '가맹점명', '이용금액', `카드 ${card.raw}`, `문의 ${mobile.raw}`],
      }),
  },
  {
    feature: 'category',
    name: 'merchant names',
    stateSchema: z.object({ merchant: z.string() }).strict(),
    allowedQuestions: exactNames('category'),
    requiredQuestions: exactNames('category'),
    minimumRequests: 3,
    placeholders: placeholdersOf('mobile', 'email'),
    send: ({ owner }) =>
      owner.post('/categories/suggest', {
        merchants: ['스타벅스 강남점', `개인택시 ${mobile.raw}`, `과외비 ${email.raw}`],
        batchId: randomUUID(),
      }),
  },
  {
    feature: 'chat',
    name: 'a ledger question',
    stateSchema: z.object({ request: z.string(), today: z.iso.date() }).strict(),
    // `merchant` offers only the words the question itself typed, never ledger merchants.
    allowedQuestions: exactNames(
      'answerable',
      'period',
      'kind',
      'category',
      'person',
      'role',
      'merchant',
    ),
    requiredQuestions: exactNames('answerable', 'period', 'kind', 'category', 'person', 'role'),
    minimumRequests: 1,
    placeholders: placeholdersOf('mobile', 'card', 'residentNumber'),
    send: ({ owner, groupId }) =>
      owner.post(`/groups/${groupId}/chat`, {
        prompt: `이번 달 식비 얼마 썼어? 내 번호 ${mobile.raw}, 카드 ${card.raw}, ${residentNumber.raw}`,
      }),
  },
  {
    feature: 'design',
    name: 'the design request guard',
    stateSchema: z.object({ request: z.string() }).strict(),
    allowedQuestions: exactNames('diaryDesign', 'otherPurpose'),
    requiredQuestions: exactNames('diaryDesign', 'otherPurpose'),
    minimumRequests: 1,
    placeholders: placeholdersOf('mobile', 'email'),
    send: ({ owner, groupId }) =>
      owner.post(`/groups/${groupId}/design/guard`, {
        request: `복숭아 테마로 바꾸고 ${mobile.raw} ${email.raw} 메모 추가`,
      }),
  },
  {
    feature: 'design',
    name: 'the generated design text review',
    stateSchema: z.object({ request: z.string(), texts: z.array(z.string()) }).strict(),
    allowedQuestions: exactNames('diaryText'),
    requiredQuestions: exactNames('diaryText'),
    minimumRequests: 1,
    placeholders: placeholdersOf('mobile', 'card'),
    send: ({ owner, groupId }) =>
      owner.post(`/groups/${groupId}/design/review`, {
        request: '복숭아 테마로 바꾸고 메모 추가',
        texts: [
          `${household.memberName}의 생일 메모`,
          `연락처 ${mobile.raw}`,
          `카드 ${card.raw} 정리`,
          `${household.groupCategory} 스티커`,
        ],
      }),
  },
];

const scriptedAnswers: Readonly<Record<string, string | number>> = Object.freeze({
  answerable: 0.9,
  period: 'this-month',
  kind: 'total',
  person: 'all',
  role: 'spender',
  diaryDesign: 0.9,
  otherPurpose: 0.05,
  diaryText: 0.9,
});

const segmentQuestionPattern = /^unit\d+_segment\d+_(merchant|amount|date|time)$/;

const segmentTextPattern = /^Segment #\d+ "([^"]*)"/;

/** The segments a careful reader would pick for each field of the synthetic card texts. */
const segmentPicks: Readonly<Record<string, RegExp>> = Object.freeze({
  merchant: /^(스타벅스|GS25|배달의민족)$/,
  amount: /\d원/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  time: /^\d{1,2}:\d{2}$/,
});

function holdsSeveralLines(sent: SentJevRequest): boolean {
  const state = extractionStateSchema.safeParse(sent.state);
  return state.success && state.data.text.includes('\n');
}

/** Answers that walk each route to its end: a multi-line statement is re-read by line, and a picked span holding several amounts gets a piece chosen. */
function scriptedAnswer(
  name: string,
  options: readonly string[],
  sent: SentJevRequest,
): string | number {
  if (name === 'multiplePayments') return holdsSeveralLines(sent) ? 0.9 : 0.1;
  const segmentField = segmentQuestionPattern.exec(name)?.[1];
  if (segmentField) {
    const segmentText = segmentTextPattern.exec(sent.questions[name].instructions)?.[1] ?? '';
    return segmentPicks[segmentField].test(segmentText) ? 0.9 : 0.1;
  }
  if (name.endsWith('_payment')) return 0.9;
  if (name.endsWith('_piece')) return options[0];

  const scripted = scriptedAnswers[name];
  if (scripted !== undefined) return scripted;
  if (!options.length) return 0.1;
  return options.includes('none') ? 'none' : options[0];
}

const running: { recorder?: JevRecorder; server?: ServerUnderTest } = {};

const seeded: { owner?: ApiSession; groupId?: string } = {};

const inspected = { egressCount: 0 };

/** Long enough for a request a route sends after answering its caller to reach the recorder. */
const lateEgressWaitMs = 1000;

function expectCleanEgress(egress: RecordedEgress): void {
  expect(egress.originalUrl).toBe(jevEndpoint);
  expect(egress.authorization === `Bearer ${jevKey}`).toBe(true);
  expect(egress.headerNames.filter(name => !allowedHeaderNames.has(name))).toEqual([]);
  for (const forbidden of forbiddenTexts) expect(egress.body).not.toContain(forbidden);
  for (const pattern of forbiddenPatterns) expect(egress.body).not.toMatch(pattern);
}

function recordedSoFar(): readonly RecordedEgress[] {
  if (!running.recorder) throw new Error('the Jev recorder is not running');
  return running.recorder.recorded;
}

async function expectOk(response: Promise<Response>): Promise<unknown> {
  const settled = await response;
  expect(settled.status).toBe(200);
  return settled.json();
}

/** Two members, a group category and ledger rows the Jev requests must never carry. */
async function seedHousehold(origin: string): Promise<{ owner: ApiSession; groupId: string }> {
  const owner = await registerAccount({
    origin,
    allowedOrigin,
    name: household.ownerName,
    email: household.ownerEmail,
    categoryConsent: categoryConsentVersion,
  });
  const member = await registerAccount({
    origin,
    allowedOrigin,
    name: household.memberName,
    email: household.memberEmail,
    categoryConsent: categoryConsentVersion,
  });
  const me = z
    .object({ groups: z.array(z.object({ id: z.string() })).min(1) })
    .parse(await expectOk(owner.get('/me')));
  const groupId = me.groups[0].id;

  const invite = z
    .object({ token: z.string() })
    .parse(await expectOk(owner.post(`/groups/${groupId}/invites`, {})));
  await expectOk(member.post('/invites/join', { token: invite.token }));
  await expectOk(
    owner.post(`/groups/${groupId}/categories`, {
      name: household.groupCategory,
      baseCategory: '식비',
    }),
  );

  for (const [index, session] of [owner, member].entries())
    await expectOk(
      session.post(`/groups/${groupId}/transactions`, {
        transactions: [
          {
            clientId: randomUUID(),
            merchant: household.merchants[index],
            issuer: '신한',
            amount: household.amounts[index],
            currency: 'KRW',
            date: seoulDate(new Date()),
            time: '12:00',
            kind: 'purchase',
            installments: 1,
            category: '식비',
            classification: 'confirmed',
            source: 'manual',
            sourceKey: null,
            refundOf: null,
          },
        ],
      }),
    );

  return { owner, groupId };
}

describe(`what ${productionImage ? `the image ${productionImage}` : 'the production entry point'} sends to Jev`, () => {
  beforeAll(async () => {
    running.recorder = await startJevRecorder({
      jevUrl: jevEndpoint,
      answer: scriptedAnswer,
      listenHost: productionImage ? '0.0.0.0' : '127.0.0.1',
      advertisedHost: productionImage ? 'host.docker.internal' : '127.0.0.1',
    });
    const serverOptions = { jevKey, recorderUrl: running.recorder.url, allowedOrigin };
    running.server = productionImage
      ? await startImageServer({ ...serverOptions, image: productionImage })
      : await startEntryPointServer(serverOptions);
    Object.assign(seeded, await seedHousehold(running.server.origin));
    expect(recordedSoFar()).toEqual([]);
  }, startupTimeoutMs);

  afterAll(async () => {
    await running.server?.stop();
    await running.recorder?.close();
  });

  it('covers every Jev feature the server reserves requests for', () => {
    expect(new Set(steps.map(step => step.feature))).toEqual(new Set(jevFeatures));
  });

  it.each(steps)('$feature: $name leaves only redacted, allowed fields', async step => {
    const { owner, groupId } = seeded;
    if (!owner || !groupId) throw new Error('the household was not seeded');
    const before = recordedSoFar().length;

    await expectOk(step.send({ owner, groupId }));
    const sent = recordedSoFar().slice(before);
    expect(sent.length).toBeGreaterThanOrEqual(step.minimumRequests);
    const questionNames: string[] = [];

    for (const egress of sent) {
      expectCleanEgress(egress);
      const body = sentBodySchema.parse(JSON.parse(egress.body));
      step.stateSchema.parse(body.state);
      questionNames.push(...Object.keys(body.questions));
    }
    inspected.egressCount += sent.length;

    const unexpected = questionNames.filter(
      questionName => !step.allowedQuestions.some(pattern => pattern.test(questionName)),
    );
    expect(unexpected).toEqual([]);
    for (const required of step.requiredQuestions)
      expect(questionNames.some(questionName => required.test(questionName))).toBe(true);

    const allSent = sent.map(egress => egress.body).join('\n');
    for (const placeholder of step.placeholders) expect(allSent).toContain(placeholder);
  });

  it('sends no merchant name for an account that never agreed to categorization', async () => {
    if (!running.server) throw new Error('the server is not running');
    const before = recordedSoFar().length;
    const unagreed = await registerAccount({
      origin: running.server.origin,
      allowedOrigin,
      name: '동의전계정',
      email: `egress-unagreed-${randomUUID()}@example.test`,
    });

    const refused = await unagreed.post('/categories/suggest', {
      merchants: ['스타벅스 강남점'],
      batchId: randomUUID(),
    });

    expect(refused.status).toBe(403);
    expect(recordedSoFar().length).toBe(before);
  });

  it('sends nothing after the steps that no step inspected', async () => {
    await new Promise(done => setTimeout(done, lateEgressWaitMs));
    for (const egress of recordedSoFar()) expectCleanEgress(egress);
    expect(recordedSoFar().length).toBe(inspected.egressCount);
  });
});
