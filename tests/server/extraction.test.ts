import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../server/app';
import { jevModel } from '../../domain/jev-model';
import { extractionReadResponseSchema } from '../../domain/extraction/jev-extraction';
import { jevDouble } from './jev-double';
import { seoulDate } from '../../domain/ledger';
import { jevServiceDailyRequestLimit } from '../../server/model/jev-client';
import { openTestStore } from './test-store';

const running: { server?: Awaited<ReturnType<typeof createApp>> } = {};

async function closeServer() {
  await running.server?.app.close();
  await running.server?.store.close();
  running.server = undefined;
}

afterEach(closeServer);

const origin = 'http://127.0.0.1:5173';

const segmentStateSchema = z.object({ text: z.string(), segments: z.array(z.string()) });

/** A synthetic Jev: segment roles come from the segment's own text, so answers follow whatever was sent. */
function fieldOf(segment: string): string | null {
  if (/^(?:가나다커피|사과택시|역삼점)$/.test(segment)) return 'merchant';
  if (/^\d[\d,]*원$/.test(segment)) return 'amount';
  if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(segment)) return 'date';
  if (/^\d{1,2}:\d{2}$/.test(segment)) return 'time';
  return null;
}

function syntheticJev(options: {
  multiple: number;
  isField?: (segment: string, field: string) => boolean;
}) {
  const isField = options.isField ?? ((segment, field) => fieldOf(segment) === field);
  return jevDouble((name, choices, sent) => {
    const fixedChoices: Record<string, string> = { kind: 'purchase', currency: 'KRW' };
    if (choices.length) return fixedChoices[name.split('_').at(-1) ?? ''] ?? choices[0];
    if (name === 'multiplePayments') return options.multiple;
    if (name.endsWith('_payment')) return 0.95;

    const match = /segment(\d+)_(\w+)$/.exec(name);
    const segment =
      segmentStateSchema.parse(sent.state).segments[Number(match?.[1])]?.replace(/^#\d+ /, '') ??
      '';
    return isField(segment, match?.[2] ?? '') ? 0.9 : 0.03;
  });
}

async function setup(
  request: typeof fetch,
  options: { configured: boolean } = { configured: true },
) {
  const server = await createApp({
    store: await openTestStore(),
    jevFetch: request,
    jevApiKey: options.configured ? 'test-secret-never-in-client' : undefined,
  });
  running.server = server;
  const response = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '테스트', email: 'extract@example.test', password: 'test-password-123!' },
  });
  return {
    origin,
    cookie: response.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
    'x-csrf-token': response.json().csrf,
  };
}

function read(headers: Record<string, string>, payload: Record<string, unknown>) {
  if (!running.server) throw new Error('server not started');
  return running.server.app.inject({
    method: 'POST',
    url: '/api/extraction/read',
    headers,
    payload,
  });
}
const usage = async () =>
  (await running.server?.store.db.prepare('SELECT SUM(requests) AS n FROM category_usage').get())
    ?.n;

it('requires a session, CSRF and strict input before calling Jev', async () => {
  const request = syntheticJev({ multiple: 0.02 });
  const headers = await setup(request);

  expect((await read({ origin }, { text: '승인' })).statusCode).toBe(401);
  expect((await read({ origin, cookie: headers.cookie }, { text: '승인' })).statusCode).toBe(403);
  expect((await read(headers, { text: '승인', merchant: 'x' })).statusCode).toBe(400);
  expect((await read(headers, { text: '   ' })).statusCode).toBe(400);
  expect((await read(headers, { text: 'x'.repeat(601) })).statusCode).toBe(400);
  expect(request).not.toHaveBeenCalled();
});

it('reads one payment in one request from redacted text and returns validated integer won', async () => {
  const request = syntheticJev({ multiple: 0.02 });
  const headers = await setup(request);
  const response = await read(headers, {
    text: '신한카드 승인 010-1234-5678 6,800원 2026/10/18 12:31 가나다커피 역삼점 누적1,234,500원',
  });

  expect(response.statusCode).toBe(200);
  const result = extractionReadResponseSchema.parse(response.json());
  expect(result.model).toBe(jevModel);
  expect(result.transactions).toEqual([
    expect.objectContaining({
      merchant: '가나다커피 역삼점',
      amount: 6800,
      date: '2026-10-18',
      time: '12:31',
      issuer: '신한카드',
      kind: 'purchase',
      issues: [],
    }),
  ]);

  expect(request).toHaveBeenCalledTimes(1);
  const body = request.mock.calls[0][1]?.body;
  if (typeof body !== 'string') throw new Error('Jev request body must be a JSON string');
  const sent = JSON.parse(body);
  expect(sent.model).toBe(jevModel);
  expect(segmentStateSchema.parse(sent.state).text).toContain('[전화번호]');
  expect(JSON.stringify(sent)).not.toContain('010-1234-5678');
  expect(await usage()).toBe(1);
});

const csvLabels = ['카드사', '가맹점', '금액', '날짜', '시간', '구분', '할부', '통화'];

/** One CSV row behind its labels, as the client frames a CSV for reading (domain/extraction/csv-framing.ts). */
const csvSection = `${csvLabels.join(',')}\r\n삼성카드,다정카페,"5,000원",2026-09-09,12:30,승인,일시불,KRW`;

it('reads a CSV row cell by cell, so the merchant is its own cell and the quoted amount parses', async () => {
  const request = syntheticJev({
    multiple: 0.02,
    isField: (segment, field) =>
      field === 'merchant' ? segment === '다정카페' : fieldOf(segment) === field,
  });
  const response = await read(await setup(request), { text: csvSection });

  expect(response.statusCode).toBe(200);
  expect(extractionReadResponseSchema.parse(response.json()).transactions).toEqual([
    expect.objectContaining({
      merchant: '다정카페',
      amount: 5000,
      date: '2026-09-09',
      time: '12:30',
      issuer: '삼성카드',
    }),
  ]);
});

/** Each column label's field, as the real Jev marks a label row's cells alongside their values. */
const labelFields: Readonly<Record<string, string>> = {
  가맹점: 'merchant',
  금액: 'amount',
  날짜: 'date',
  시간: 'time',
};

it('reads a CSV row whose label cells Jev also marks as their fields, with kind evidence from the row', async () => {
  const request = syntheticJev({
    multiple: 0.02,
    isField: (segment, field) =>
      labelFields[segment] === field ||
      (field === 'merchant' ? segment === '다정카페' : fieldOf(segment) === field),
  });
  const response = await read(await setup(request), { text: csvSection });

  expect(response.statusCode).toBe(200);
  expect(extractionReadResponseSchema.parse(response.json()).transactions).toEqual([
    expect.objectContaining({
      merchant: '다정카페',
      amount: 5000,
      date: '2026-09-09',
      time: '12:30',
      evidence: expect.objectContaining({ kind: '승인' }),
    }),
  ]);
});

/** A Jev that marks every non-label segment as the merchant, as the real Jev did when a CSV row was one segment. */
function rowWideMerchantJev(labels: readonly string[]) {
  return syntheticJev({
    multiple: 0.02,
    isField: (segment, field) =>
      field === 'merchant' ? !labels.includes(segment) : fieldOf(segment) === field,
  });
}

const tsvSection =
  '카드사\t가맹점\t금액\t날짜\t시간\n삼성카드\t다정카페\t5,000원\t2026-09-09\t12:30';

it.each([
  ['CSV', csvSection],
  ['TSV', tsvSection],
])(
  'refuses a merchant that spans every cell of a %s row and keeps the other fields',
  async (_format, text) => {
    const response = await read(await setup(rowWideMerchantJev(csvLabels)), { text });

    expect(response.statusCode).toBe(200);
    expect(extractionReadResponseSchema.parse(response.json()).transactions).toEqual([
      expect.objectContaining({ merchant: null, amount: 5000, date: '2026-09-09', time: '12:30' }),
    ]);
  },
);

/** A Jev that marks exactly the listed segments as the merchant. */
function listedMerchantJev(merchantSegments: readonly string[]) {
  return syntheticJev({
    multiple: 0.02,
    isField: (segment, field) =>
      field === 'merchant' ? merchantSegments.includes(segment) : fieldOf(segment) === field,
  });
}

it.each([
  { input: 'a headerless comma line', text: '삼성카드,다정카페,"5,000원",2026-09-09,12:30' },
  {
    input: 'a semicolon file',
    text: '카드사;가맹점;금액;날짜\n삼성카드;다정카페;5000원;2026-09-09',
  },
  { input: 'numeric columns beside a text column', text: '다정카페,5000,2026-09-09 12:30' },
  { input: 'a comma before a short number', text: '다정카페,15000,3 2026-09-09' },
  {
    input: 'an unpaired inch mark inside a cell',
    text: '삼성카드,모니터 27" 매장,5000원,2026-09-09',
  },
  {
    input: 'a merchant starting on a quote that never closes',
    text: '삼성카드,LG "울트라기어 모니터,5000원,2026-09-09',
    merchantSegments: ['"울트라기어', '모니터,5000원,2026-09-09'],
  },
  {
    input: 'a quote that closes mid-cell',
    text: '삼성카드,LG "울트라기어 모니터,"5,000원",2026-09-09',
    merchantSegments: ['"울트라기어', '모니터,"5,000원",2026-09-09'],
  },
  { input: 'numeric columns that look like digit grouping', text: '다정카페,15000,150,300' },
])(
  'refuses a merchant that is a whole delimited line: $input',
  async ({ text, merchantSegments }) => {
    const request = merchantSegments
      ? listedMerchantJev(merchantSegments)
      : rowWideMerchantJev(csvLabels);
    const response = await read(await setup(request), { text });

    expect(response.statusCode).toBe(200);
    const merchants = extractionReadResponseSchema
      .parse(response.json())
      .transactions.map(row => row.merchant);
    expect(merchants.filter(merchant => merchant !== null)).toEqual([]);
  },
);

it('keeps a merchant whose only commas group the digits of a number', async () => {
  const request = listedMerchantJev(['다정카페', '1,000,000']);
  const response = await read(await setup(request), {
    text: '삼성카드 승인 다정카페 1,000,000 5,000원 2026-09-09 12:30',
  });

  expect(response.statusCode).toBe(200);
  expect(extractionReadResponseSchema.parse(response.json()).transactions).toEqual([
    expect.objectContaining({ merchant: '다정카페 1,000,000', amount: 5000 }),
  ]);
});

it('keeps a merchant that is one quoted cell with commas in a label-row CSV', async () => {
  const text = `${csvLabels.slice(0, 4).join(',')}\r\n삼성카드,"다정카페, 합정점, 2층","5,000원",2026-09-09`;
  const response = await read(await setup(listedMerchantJev(['다정카페,', '합정점,', '2층'])), {
    text,
  });

  expect(response.statusCode).toBe(200);
  expect(extractionReadResponseSchema.parse(response.json()).transactions).toEqual([
    expect.objectContaining({ merchant: '다정카페, 합정점, 2층', amount: 5000 }),
  ]);
});

it('shows Jev a quoted CSV cell unescaped and keeps its escaped text as the evidence', async () => {
  const request = syntheticJev({
    multiple: 0.02,
    isField: (segment, field) =>
      field === 'merchant'
        ? ['다정', '"별"', '카페'].includes(segment)
        : fieldOf(segment) === field,
  });
  const text = `${csvLabels.slice(0, 4).join(',')}\r\n삼성카드,"다정 ""별"" 카페","5,000원",2026-09-09`;
  const response = await read(await setup(request), { text });

  expect(response.statusCode).toBe(200);
  const [row] = extractionReadResponseSchema.parse(response.json()).transactions;
  expect(row).toMatchObject({ merchant: '다정 "별" 카페', amount: 5000 });
  expect(row.evidence.merchant).toBe('다정 ""별"" 카페');
  expect(row.issues.filter(issue => issue.startsWith('merchant:'))).toEqual([]);
});

it('re-reads a section holding several payments line by line and returns unused reservations', async () => {
  const answers = { multiple: 0.98 };
  const request = syntheticJev(answers);
  const headers = await setup(request);
  const response = await read(headers, {
    text: '2026-10-01 하나카드 승인 4,500원 가나다커피\n2026-10-02 하나카드 승인 12,000원 사과택시',
  });

  expect(response.statusCode).toBe(200);
  expect(
    extractionReadResponseSchema
      .parse(response.json())
      .transactions.map(row => [row.merchant, row.amount, row.date]),
  ).toEqual([
    ['가나다커피', 4500, '2026-10-01'],
    ['사과택시', 12000, '2026-10-02'],
  ]);
  expect(request).toHaveBeenCalledTimes(2);
  expect(await usage()).toBe(2);

  answers.multiple = 0.02;
  request.mockClear();
  await read(headers, { text: '하나카드 승인 4,500원 2026-10-01 가나다커피' });
  expect(request).toHaveBeenCalledTimes(1);
  expect(await usage()).toBe(3);
});

it('drops message header lines Jev counts as part of a payment but holds no payment value', async () => {
  const request = syntheticJev({ multiple: 0.98 });
  const headers = await setup(request);
  const response = await read(headers, {
    text: [
      '[Web발신]',
      '하나카드 승인 4,500원 2026-10-01 가나다커피',
      '[Web발신]',
      '하나카드 승인 12,000원 2026-10-02 사과택시',
    ].join('\n'),
  });

  expect(response.statusCode).toBe(200);
  expect(
    extractionReadResponseSchema
      .parse(response.json())
      .transactions.map(row => [row.merchant, row.amount, row.date]),
  ).toEqual([
    ['가나다커피', 4500, '2026-10-01'],
    ['사과택시', 12000, '2026-10-02'],
  ]);
});

/** Like the real Jev on a paste: a payment line it has already been asked about in the request reads as no new payment. */
function repeatBlindJev() {
  const fixedChoices: Record<string, string> = { kind: 'purchase', currency: 'KRW' };
  const scopedLine = (instructions: string) => /line \d+ \("(.*)"\)/.exec(instructions)?.[1];

  return jevDouble((name, choices, sent) => {
    if (choices.length) return fixedChoices[name.split('_').at(-1) ?? ''] ?? choices[0];
    if (name === 'multiplePayments') return 0.98;
    if (name.endsWith('_payment')) {
      const paymentLines = Object.entries(sent.questions)
        .filter(([key]) => key.endsWith('_payment'))
        .map(([key, question]) => ({ key, line: scopedLine(question.instructions) }));
      const own = paymentLines.findIndex(question => question.key === name);
      const first = paymentLines.findIndex(question => question.line === paymentLines[own].line);
      return first === own ? 0.95 : 0.03;
    }

    const match = /segment(\d+)_(\w+)$/.exec(name);
    const segment =
      segmentStateSchema.parse(sent.state).segments[Number(match?.[1])]?.replace(/^#\d+ /, '') ??
      '';
    return fieldOf(segment) === match?.[2] ? 0.9 : 0.03;
  });
}

it('reads a line repeated word for word once and returns a row for every repeat', async () => {
  const line = '하나카드 승인 4,500원 2026-10-01 가나다커피';
  const headers = await setup(repeatBlindJev());

  const response = await read(headers, {
    text: [line, '하나카드 승인 12,000원 2026-10-02 사과택시', line].join('\n'),
  });

  expect(response.statusCode).toBe(200);
  expect(
    extractionReadResponseSchema
      .parse(response.json())
      .transactions.map(row => [row.merchant, row.amount, row.date]),
  ).toEqual([
    ['가나다커피', 4500, '2026-10-01'],
    ['사과택시', 12000, '2026-10-02'],
    ['가나다커피', 4500, '2026-10-01'],
  ]);
});

const joinedSpan = '6,800원(일시불)2026/10/21';

/** A synthetic Jev that picks the joined amount-and-date segment for both fields and answers each piece question with `piece`. */
function joinedSpanJev(
  piece: (choices: readonly string[], name: string) => string,
  multiplePayments = 0.02,
) {
  const fixedChoices: Record<string, string> = { kind: 'purchase', currency: 'KRW' };

  return jevDouble((name, choices, sent) => {
    if (name.endsWith('_piece')) return piece(choices, name);
    if (choices.length) return fixedChoices[name.split('_').at(-1) ?? ''] ?? choices[0];
    if (name === 'multiplePayments') return multiplePayments;
    if (name.endsWith('_payment')) return 0.95;

    const match = /segment(\d+)_(\w+)$/.exec(name);
    const segment =
      segmentStateSchema.parse(sent.state).segments[Number(match?.[1])]?.replace(/^#\d+ /, '') ??
      '';
    if (segment === joinedSpan)
      return match?.[2] === 'amount' || match?.[2] === 'date' ? 0.9 : 0.03;
    return fieldOf(segment) === match?.[2] ? 0.9 : 0.03;
  });
}

const joinedSpanText = `신한카드 승인 ${joinedSpan} 12:31 가나다커피`;

it('asks one more request to choose the amount inside a span that holds several numbers', async () => {
  const request = joinedSpanJev(choices => (choices.includes('6,800') ? '6,800' : '2026/10/21'));
  const headers = await setup(request);
  const response = await read(headers, { text: joinedSpanText });

  expect(response.statusCode).toBe(200);
  expect(extractionReadResponseSchema.parse(response.json()).transactions).toEqual([
    expect.objectContaining({
      amount: 6800,
      date: '2026-10-21',
      time: '12:31',
      merchant: '가나다커피',
      issues: [],
    }),
  ]);
  expect(request).toHaveBeenCalledTimes(2);
  expect(await usage()).toBe(2);
});

it('asks the span choice once for a repeated line and applies it to every repeat', async () => {
  // A repeat asked again would read as already answered: only the first row's pieces are chosen.
  const request = joinedSpanJev((choices, name) => {
    if (!name.startsWith('row0_')) return 'none';
    return choices.includes('6,800') ? '6,800' : '2026/10/21';
  }, 0.98);
  const headers = await setup(request);

  const response = await read(headers, { text: [joinedSpanText, joinedSpanText].join('\n') });

  expect(response.statusCode).toBe(200);
  expect(
    extractionReadResponseSchema
      .parse(response.json())
      .transactions.map(row => [row.merchant, row.amount, row.date]),
  ).toEqual([
    ['가나다커피', 6800, '2026-10-21'],
    ['가나다커피', 6800, '2026-10-21'],
  ]);
});

it('keeps the read row for manual entry when the span choice has no quota left or fails', async () => {
  const choosing = joinedSpanJev(choices => (choices.includes('6,800') ? '6,800' : '2026/10/21'));
  const request = vi.fn<typeof fetch>(async (url, init) => {
    await running.server?.store.db
      .prepare(
        'INSERT INTO category_usage VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET requests=excluded.requests',
      )
      .run('other-synthetic-user', seoulDate(new Date()), jevServiceDailyRequestLimit);
    return choosing(url, init);
  });
  const headers = await setup(request);

  const quotaStopped = await read(headers, { text: joinedSpanText });
  expect(quotaStopped.statusCode).toBe(200);
  expect(extractionReadResponseSchema.parse(quotaStopped.json()).transactions).toEqual([
    expect.objectContaining({
      amount: null,
      date: null,
      merchant: '가나다커피',
      issues: expect.arrayContaining(['amount:missing', 'date:missing']),
    }),
  ]);
  expect(request).toHaveBeenCalledTimes(1);

  await running.server?.store.db.prepare('DELETE FROM category_usage').run();
  const failing = joinedSpanJev(() => 'not-offered');
  request.mockClear();
  request.mockImplementation(failing);
  const failedChoice = await read(headers, { text: joinedSpanText });
  expect(failedChoice.statusCode).toBe(200);
  expect(extractionReadResponseSchema.parse(failedChoice.json()).transactions).toEqual([
    expect.objectContaining({ amount: null, date: null, merchant: '가나다커피' }),
  ]);
  expect(request).toHaveBeenCalledTimes(2);
  expect(await usage()).toBe(2);
});

it('refuses a line too long to ask about without calling Jev', async () => {
  const request = syntheticJev({ multiple: 0.02 });
  const headers = await setup(request);
  const response = await read(headers, {
    text: Array.from({ length: 70 }, (_, index) => `w${index}`).join(' '),
  });

  expect(response.statusCode).toBe(422);
  expect(request).not.toHaveBeenCalled();
});

it('fails closed with a fixed message on provider errors, invalid answers or a missing key', async () => {
  const request = vi.fn<typeof fetch>(
    async () => new Response('test-secret-never-in-client 가나다커피', { status: 500 }),
  );
  const headers = await setup(request);
  const text = '신한카드 승인 6,800원 2026/10/18 12:31 가나다커피';

  const failed = await read(headers, { text });
  expect(failed.statusCode).toBe(503);
  expect(failed.body).not.toContain('test-secret');
  expect(failed.body).not.toContain('가나다커피');

  request.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          model: jevModel,
          answers: {},
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      ),
  );
  expect((await read(headers, { text })).statusCode).toBe(503);

  await closeServer();
  request.mockClear();
  const unconfigured = await setup(request, { configured: false });
  expect((await read(unconfigured, { text })).statusCode).toBe(503);
  expect(request).not.toHaveBeenCalled();
});

function columnJev(choices: Record<string, string>) {
  return jevDouble(name => choices[name] ?? 'none');
}

function columns(headers: Record<string, string>, payload: Record<string, unknown>) {
  if (!running.server) throw new Error('server not started');
  return running.server.app.inject({
    method: 'POST',
    url: '/api/extraction/columns',
    headers,
    payload,
  });
}

it('suggests table columns from redacted headers in one request', async () => {
  const request = columnJev({ merchantColumn: '1', amountColumn: '4', dateColumn: '3' });
  const headers = await setup(request);
  const response = await columns(headers, {
    headers: ['가맹점', '결제원금', '이용일', '이용금액', '담당 010-1234-5678'],
  });

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    model: jevModel,
    mapping: { merchantColumn: 1, amountColumn: 4, dateColumn: 3 },
  });
  expect(request).toHaveBeenCalledTimes(1);
  const sent = request.mock.calls[0][1]?.body;
  if (typeof sent !== 'string') throw new Error('Jev request body must be a JSON string');
  expect(sent).not.toContain('010-1234-5678');
  expect(await usage()).toBe(1);
});

it('answers null without a merchant or amount and refuses a reused column', async () => {
  const request = columnJev({ merchantColumn: '1', amountColumn: 'none', dateColumn: '3' });
  const headers = await setup(request);
  expect(
    (await columns(headers, { headers: ['가맹점', '결제원금', '이용일'] })).json().mapping,
  ).toBeNull();

  request.mockImplementation(columnJev({ merchantColumn: '1', amountColumn: '1' }));
  expect((await columns(headers, { headers: ['가맹점', '결제원금', '이용일'] })).statusCode).toBe(
    422,
  );

  expect((await columns(headers, { headers: ['   '], extra: 1 })).statusCode).toBe(400);
  expect((await columns(headers, { headers: Array(65).fill('열') })).statusCode).toBe(400);
});
