import { z } from 'zod';
import { extractedTransactionSchema, type ExtractedTransaction } from '../contracts';
import {
  yesThreshold,
  type JevAnswerReader,
  type JevQuestion,
  type JevQuestions,
} from '../jev-model';
import { extractionSectionCharacterLimit } from './import-limits';
import { delimitedSectionCells } from './csv-framing';
import { prepareExtractionReview } from './extraction';

/** Whitespace-separated pieces one payment may hold; a longer payment is refused rather than truncated. */
export const paymentSegmentLimit = 60;

/** Pieces one Jev extraction request asks about, keeping a request well inside the provider's context. */
export const requestSegmentLimit = 80;

export const extractionReadRequestSchema = z
  .object({
    text: z
      .string()
      .min(1)
      .max(extractionSectionCharacterLimit)
      .refine(text => text.trim().length > 0),
  })
  .strict();

export const extractedReviewSchema = extractedTransactionSchema
  .extend({ issues: z.array(z.string()) })
  .strict();

export const extractionReadResponseSchema = z
  .object({
    // The server enforces the pin; an installed app must survive a server-side model bump.
    model: z.string().min(1),
    transactions: z.array(extractedReviewSchema).max(100),
  })
  .strict();

export const extractionDisclosure =
  '원문을 읽을 때 전화번호·주민등록번호·카드번호·이메일을 가린 원문을 Speely 서버와 외부 TypeSafe Jev API로 보냅니다. 읽은 결과는 등록 전에 직접 확인하고 고칠 수 있어요. 원문에 다른 개인정보가 있다면 먼저 지워 주세요.';

export type ExtractedReview = z.infer<typeof extractedReviewSchema>;

/** A whitespace-separated word of the text; `cell` numbers the CSV cell it lies in, 0 throughout plain text. `text` reads a quoted cell's "" as ". */
export type Segment = {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly cell: number;
  readonly quoted: boolean;
};

/** One payment's candidate span: segments [first, last) of the section, optionally confined to one line. */
export type PaymentUnit = {
  readonly first: number;
  readonly last: number;
  readonly line: number | null;
};

const segmentFields = ['merchant', 'amount', 'date', 'time'] as const;

type SegmentField = (typeof segmentFields)[number];

const segmentFieldDescriptions: Readonly<Record<SegmentField, string>> = {
  merchant:
    'the merchant (store) name where the card was used. Not the card issuer, the cardholder, an amount, a date, a time or a status word such as 승인/취소/일시불',
  amount:
    'the amount charged or refunded by this payment. Not a running total (누적), balance, limit or card number',
  date: 'the calendar date of this payment',
  time: 'the time of day of this payment',
};

/** Issuer names as they appear in Korean card messages; only names present in the text are offered to Jev. */
const knownIssuers = Object.freeze([
  'KB국민카드',
  '국민카드',
  'KB국민체크',
  '신한카드',
  '신한체크',
  '삼성카드',
  '현대카드',
  '롯데카드',
  '우리카드',
  '우리체크',
  '하나카드',
  '하나체크',
  'BC카드',
  '비씨카드',
  'NH농협카드',
  '농협카드',
  'NH체크',
  '씨티카드',
  'IBK기업은행',
  '기업카드',
  '카카오뱅크',
  '토스뱅크',
  '케이뱅크',
  '카카오페이',
  '네이버페이',
  '토스페이',
]);

const noIssuer = '없음';
const unknownInstallments = '확인 불가';
const installmentMonthLimit = 36;
const foreignCurrencies = Object.freeze(['USD', 'JPY', 'EUR', 'CNY', 'GBP']);
const otherCurrency = '기타';

/** A quoted CSV cell's text as written: an escaped "" is one ". */
function unescapedCellText(text: string, quoted: boolean): string {
  return quoted ? text.replaceAll('""', '"') : text;
}

/** Words of the text; a framed CSV or TSV section is split at its cells too, so one cell can be picked without its row. */
export function splitSegments(text: string): Segment[] {
  const cells = delimitedSectionCells(text) ?? [{ start: 0, end: text.length, quoted: false }];
  return cells.flatMap((cell, cellIndex) =>
    [...text.slice(cell.start, cell.end).matchAll(/\S+/g)].map(match => ({
      text: unescapedCellText(match[0], cell.quoted),
      start: cell.start + match.index,
      end: cell.start + match.index + match[0].length,
      cell: cellIndex,
      quoted: cell.quoted,
    })),
  );
}

/** The whole section as one payment, when it is short enough to ask about at once. */
export function sectionUnit(segments: readonly Segment[]): PaymentUnit | null {
  if (!segments.length || segments.length > paymentSegmentLimit) return null;
  return { first: 0, last: segments.length, line: null };
}

/** One unit per non-empty line, for sections that hold several payments; a line too long to ask about refuses the section. */
export function lineUnits(
  text: string,
  segments: readonly Segment[],
): { units: PaymentUnit[] } | { refusal: string } {
  const units: PaymentUnit[] = [];
  let lineStart = 0;

  for (const [lineIndex, line] of text.split('\n').entries()) {
    const lineEnd = lineStart + line.length,
      first = segments.findIndex(segment => segment.start >= lineStart),
      inLine = segments.filter(
        segment => segment.start >= lineStart && segment.end <= lineEnd,
      ).length;

    if (inLine > paymentSegmentLimit)
      return {
        refusal: `한 줄의 단어가 ${paymentSegmentLimit}개를 넘어요. 거래마다 줄을 나눠 주세요.`,
      };
    if (inLine) units.push({ first, last: first + inLine, line: lineIndex + 1 });
    lineStart = lineEnd + 1;
  }

  return { units };
}

/** Group units into requests that each ask about at most requestSegmentLimit segments. */
export function batchUnits(units: readonly PaymentUnit[]): PaymentUnit[][] {
  const batches: PaymentUnit[][] = [];
  let current: PaymentUnit[] = [];
  let size = 0;

  for (const unit of units) {
    const unitSize = unit.last - unit.first;

    if (current.length && size + unitSize > requestSegmentLimit) {
      batches.push(current);
      current = [];
      size = 0;
    }

    current.push(unit);
    size += unitSize;
  }

  if (current.length) batches.push(current);
  return batches;
}

export function extractionState(text: string, segments: readonly Segment[]) {
  return { text, segments: segments.map((segment, index) => `#${index} ${segment.text}`) };
}

const unitKey = (unitIndex: number, name: string) => `unit${unitIndex}_${name}`;

const segmentKey = (unitIndex: number, segmentIndex: number, field: SegmentField) =>
  unitKey(unitIndex, `segment${segmentIndex}_${field}`);

export const multiplePaymentsKey = 'multiplePayments';

export function holdsMultiplePayments(answers: JevAnswerReader): boolean {
  return answers.noul(multiplePaymentsKey) >= yesThreshold;
}

/** Asked with a single-unit request: when likely, the section is re-read line by line. */
export const multiplePaymentsQuestion: JevQuestion = {
  type: 'noul',
  instructions:
    'The text reports two or more separate card payments or cancellations (not one payment spread over several lines).',
};

function unitScope(unit: PaymentUnit, text: string) {
  return unit.line === null
    ? 'this text'
    : `line ${unit.line} ("${text.split('\n')[unit.line - 1].trim()}")`;
}

function issuerCandidates(unitText: string): string[] {
  return knownIssuers.filter(name => unitText.includes(name));
}

function unitText(text: string, segments: readonly Segment[], unit: PaymentUnit) {
  return text.slice(segments[unit.first].start, segments[unit.last - 1].end);
}

export function unitQuestions(options: {
  text: string;
  segments: readonly Segment[];
  unit: PaymentUnit;
  unitIndex: number;
}): JevQuestions {
  const { text, segments, unit, unitIndex } = options,
    scope = unitScope(unit, text),
    questions: Record<string, JevQuestion> = {};

  questions[unitKey(unitIndex, 'payment')] = {
    type: 'noul',
    instructions: `${scope} reports an actual card payment or its cancellation/refund. Not an OTP, advertisement, monthly bill settlement, transfer, balance or limit notice.`,
  };

  questions[unitKey(unitIndex, 'kind')] = {
    type: 'choice',
    instructions: `Is the payment in ${scope} a purchase or a cancellation/refund?`,
    criteria: {
      purchase: '승인 or 결제: a completed purchase',
      refund: '취소, 부분취소 or 환불: a cancellation or refund',
    },
  };

  questions[unitKey(unitIndex, 'installments')] = {
    type: 'choice',
    instructions: `How many monthly installments does the payment in ${scope} have?`,
    criteria: {
      '1': '일시불, a single payment',
      ...Object.fromEntries(
        Array.from({ length: installmentMonthLimit - 1 }, (_, index) => [
          String(index + 2),
          `${index + 2}개월 할부`,
        ]),
      ),
      [unknownInstallments]: 'the text does not say',
    },
  };

  questions[unitKey(unitIndex, 'currency')] = {
    type: 'choice',
    instructions: `Which currency is the amount of the payment in ${scope}?`,
    criteria: {
      KRW: '원 or KRW, or no currency shown',
      ...Object.fromEntries(foreignCurrencies.map(code => [code, null])),
      [otherCurrency]: 'another currency',
    },
  };

  const issuers = issuerCandidates(unitText(text, segments, unit));

  if (issuers.length)
    questions[unitKey(unitIndex, 'issuer')] = {
      type: 'choice',
      instructions: `Which card issuer or payment provider charged the payment in ${scope}?`,
      criteria: {
        ...Object.fromEntries(issuers.map(name => [name, null])),
        [noIssuer]: 'none of these is the issuer',
      },
    };

  for (let index = unit.first; index < unit.last; index++)
    for (const field of segmentFields)
      questions[segmentKey(unitIndex, index, field)] = {
        type: 'noul',
        instructions: `Segment #${index} "${segments[index].text}" is part of ${segmentFieldDescriptions[field]} in ${scope}.`,
      };

  return questions;
}

/** A field's pick: `evidence` is the exact source text, `value` reads a quoted cell's "" as ". */
type SelectedSpan = { readonly evidence: string; readonly value: string };

/** The contiguous yes-segments inside one cell, or null when none, a gap or several cells. */
function selectedSpan(options: {
  text: string;
  segments: readonly Segment[];
  unit: PaymentUnit;
  yes: (index: number) => boolean;
}): SelectedSpan | null {
  const selected: number[] = [];

  for (let index = options.unit.first; index < options.unit.last; index++)
    if (options.yes(index)) selected.push(index);

  if (!selected.length) return null;
  const first = selected[0];
  const last = selected[selected.length - 1];
  if (last - first + 1 !== selected.length) return null;
  // A span across CSV cells (a whole row) is no single field's value.
  if (options.segments[first].cell !== options.segments[last].cell) return null;
  const evidence = options.text.slice(options.segments[first].start, options.segments[last].end);
  return { evidence, value: unescapedCellText(evidence, options.segments[first].quoted) };
}

/** A single whole-won integer in the evidence, or null for none, several, decimals or out of range. */
export function parseWon(evidence: string): number | null {
  const numbers = evidence.match(/\d[\d,.]*/g) ?? [];
  if (numbers.length !== 1 || !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(numbers[0])) return null;
  const amount = Number(numbers[0].replaceAll(',', ''));
  return Number.isSafeInteger(amount) && amount >= 1 && amount <= 1_000_000_000 ? amount : null;
}

/** A full calendar date written with its year; a date without a year is never completed by guessing. */
export function parseFullDate(evidence: string): string | null {
  const dates = [
    ...evidence.matchAll(/(\d{4})\s*(?:[-./]|년)\s*(\d{1,2})\s*(?:[-./]|월)\s*(\d{1,2})/g),
  ];
  if (dates.length !== 1 || (evidence.match(/\d+/g) ?? []).length !== 3) return null;
  const [year, month, day] = dates[0].slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseClockTime(evidence: string): string | null {
  const times = [...evidence.matchAll(/(\d{1,2}):(\d{2})(?::\d{2})?/g)];
  if (times.length !== 1) return null;
  const [hour, minute] = times[0].slice(1).map(Number);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

const refundWords = /부분취소|승인취소|취소|환불/;

/** The source word behind the kind; a purchase in text that also says 취소/환불 gets none, so the row asks for review. */
function kindEvidence(unitSource: string, kind: 'purchase' | 'refund'): string | null {
  if (kind === 'refund') return unitSource.match(refundWords)?.[0] ?? null;
  if (refundWords.test(unitSource)) return null;
  return unitSource.match(/승인|결제|사용|일시불|할부/)?.[0] ?? null;
}

const evidenceShape = extractedTransactionSchema.shape.evidence.shape;

/** A comma that groups digits: a digit before it and exactly three after (5,000; not 5000,2026 or 15000,3). */
function isThousandsComma(span: string, index: number): boolean {
  return /\d/.test(span[index - 1] ?? '') && /^\d{3}(?!\d)/.test(span.slice(index + 1));
}

function isFieldSeparator(span: string, index: number): boolean {
  const character = span[index];
  if (character === '\t' || character === ';') return true;
  return character === ',' && !isThousandsComma(span, index);
}

/** The separators counted, and where a quoted cell opened and never closed, if one did. */
type SeparatorScan = { readonly count: number; readonly unclosedQuote: number | null };

function scanSeparators(span: string): SeparatorScan {
  let count = 0;
  let quoteStart: number | null = null;
  let atCellStart = true;

  for (let i = 0; i < span.length; i++) {
    const character = span[i];

    if (quoteStart !== null) {
      if (character !== '"') continue;
      if (span[i + 1] === '"') i++;
      else quoteStart = null;
      continue;
    }

    if (character === '"' && atCellStart) {
      quoteStart = i;
      atCellStart = false;
      continue;
    }

    const separator = isFieldSeparator(span, i);
    if (separator) count++;
    atCellStart = separator || character === '\n';
  }

  return { count, unclosedQuote: quoteStart };
}

/** Every separator from `from` on, with quotes read as plain characters. */
function unquotedSeparatorCount(span: string, from: number): number {
  let count = 0;
  for (let i = from; i < span.length; i++) if (isFieldSeparator(span, i)) count++;
  return count;
}

/** Separators that split fields in a delimited line: , ; or tab outside quoted cells, a thousands comma excepted. A " opens a quoted cell only where a cell starts; one that never closes quoted nothing. */
function fieldSeparatorCount(span: string): number {
  const scan = scanSeparators(span);
  if (scan.unclosedQuote === null) return scan.count;
  return scan.count + unquotedSeparatorCount(span, scan.unclosedQuote + 1);
}

/** A merchant with this many field separators is a whole delimited line, not a store name. */
const delimitedLineSeparatorCount = 2;

/** A span longer than its field allows, or a merchant that is a whole delimited line, is refused for that field alone. */
function fitsField(field: SegmentField, span: SelectedSpan | null): SelectedSpan | null {
  if (span === null || !evidenceShape[field].safeParse(span.evidence).success) return null;
  if (field !== 'merchant') return span;
  if (!extractedTransactionSchema.shape.merchant.safeParse(span.value).success) return null;
  return fieldSeparatorCount(span.evidence) >= delimitedLineSeparatorCount ? null : span;
}

function paymentKind(choice: string): 'purchase' | 'refund' | null {
  if (choice === 'purchase' || choice === 'refund') return choice;
  return null;
}

function installmentsFrom(choice: string): number | null {
  if (choice === unknownInstallments) return null;
  const months = Number(choice);
  return Number.isInteger(months) && months >= 1 && months <= installmentMonthLimit ? months : null;
}

/** Whether Jev picked any merchant, amount, date or time for the row; a unit with none (a "[Web발신]" header line) is no payment to review. */
export function holdsPaymentValue(row: ExtractedTransaction): boolean {
  return segmentFields.some(field => row[field] !== null || row.evidence[field] !== null);
}

/** Build one reviewed row from validated answers, or null when Jev says the unit is no payment or picked no value in it. Every value is copied from or checked against the text. */
export function readPaymentUnit(options: {
  text: string;
  segments: readonly Segment[];
  unit: PaymentUnit;
  unitIndex: number;
  answers: JevAnswerReader;
}): ExtractedReview | null {
  const { text, segments, unit, unitIndex, answers } = options;
  if (answers.noul(unitKey(unitIndex, 'payment')) < yesThreshold) return null;

  const span = (field: SegmentField) =>
    fitsField(
      field,
      selectedSpan({
        text,
        segments,
        unit,
        yes: index => answers.noul(segmentKey(unitIndex, index, field)) >= yesThreshold,
      }),
    );
  const merchant = span('merchant');
  const amount = span('amount');
  const date = span('date');
  const time = span('time');

  const kind = paymentKind(answers.choice(unitKey(unitIndex, 'kind')));
  const unitSource = unitText(text, segments, unit);

  const currencyChoice = answers.choice(unitKey(unitIndex, 'currency'));
  const issuers = issuerCandidates(unitSource);
  const issuerChoice = issuers.length ? answers.choice(unitKey(unitIndex, 'issuer')) : noIssuer;
  const issuer = issuers.includes(issuerChoice) ? issuerChoice : null;

  const row: ExtractedTransaction = {
    issuer,
    merchant: merchant?.value ?? null,
    amount: amount === null ? null : parseWon(amount.value),
    currency: currencyChoice === otherCurrency ? null : currencyChoice,
    date: date === null ? null : parseFullDate(date.value),
    time: time === null ? null : parseClockTime(time.value),
    kind,
    installments: installmentsFrom(answers.choice(unitKey(unitIndex, 'installments'))),
    category: '기타',
    evidence: {
      issuer,
      merchant: merchant?.evidence ?? null,
      amount: amount?.evidence ?? null,
      date: date?.evidence ?? null,
      time: time?.evidence ?? null,
      kind: kind === null ? null : kindEvidence(unitSource, kind),
    },
  };
  if (!holdsPaymentValue(row)) return null;

  return extractedReviewSchema.parse(
    prepareExtractionReview(extractedTransactionSchema.parse(row), text),
  );
}

type ChoiceField = 'amount' | 'date';

/** A picked amount or date span that did not parse as one value, with the values inside it Jev may choose from. */
export type SpanChoice = {
  readonly rowIndex: number;
  readonly field: ChoiceField;
  readonly candidates: readonly string[];
};

const spanCandidatePatterns: Readonly<Record<ChoiceField, RegExp>> = {
  amount: /\d[\d,.]*/g,
  date: /\d{4}\s*(?:[-./]|년)\s*\d{1,2}\s*(?:[-./]|월)\s*\d{1,2}/g,
};

const spanParsers: Readonly<Record<ChoiceField, (evidence: string) => number | string | null>> = {
  amount: parseWon,
  date: parseFullDate,
};

/** How a span's numbers are counted, and how many one value of the field is written with. */
const spanNumberPatterns: Readonly<Record<ChoiceField, RegExp>> = {
  amount: /\d[\d,.]*/g,
  date: /\d+/g,
};

const numbersInOneValue: Readonly<Record<ChoiceField, number>> = { amount: 1, date: 3 };

function holdsSeveralValues(field: ChoiceField, span: string): boolean {
  return (span.match(spanNumberPatterns[field]) ?? []).length > numbersInOneValue[field];
}

const noCandidate = 'none';

const spanChoiceKey = (choice: SpanChoice) => `row${choice.rowIndex}_${choice.field}_piece`;

/** Rows whose picked amount or date span holds several values ("6,800원(일시불)10/21"); each value that parses on its own becomes a candidate. */
export function findSpanChoices(rows: readonly ExtractedReview[]): SpanChoice[] {
  return rows.flatMap((row, rowIndex) =>
    (['amount', 'date'] as const).flatMap(field => {
      const span = row.evidence[field];
      if (row[field] !== null || span === null || !holdsSeveralValues(field, span)) return [];
      const candidates = [
        ...new Set([...span.matchAll(spanCandidatePatterns[field])].map(match => match[0])),
      ].filter(piece => spanParsers[field](piece) !== null);
      return candidates.length ? [{ rowIndex, field, candidates }] : [];
    }),
  );
}

export function spanChoiceQuestions(
  rows: readonly ExtractedReview[],
  choices: readonly SpanChoice[],
): JevQuestions {
  return Object.fromEntries(
    choices.map(choice => [
      spanChoiceKey(choice),
      {
        type: 'choice',
        instructions: `Payment ${choice.rowIndex + 1} (merchant "${rows[choice.rowIndex].merchant ?? 'unknown'}"): which piece of "${rows[choice.rowIndex].evidence[choice.field]}" is ${segmentFieldDescriptions[choice.field]}?`,
        criteria: {
          ...Object.fromEntries(choice.candidates.map(piece => [piece, null])),
          [noCandidate]: 'none of these pieces',
        },
      } satisfies JevQuestion,
    ]),
  );
}

/** Rows with each chosen piece as the field's value and evidence, revalidated against the text; a none answer leaves the field for manual entry. */
export function applySpanChoices(options: {
  text: string;
  rows: readonly ExtractedReview[];
  choices: readonly SpanChoice[];
  answers: JevAnswerReader;
}): ExtractedReview[] {
  return options.rows.map((row, rowIndex) => {
    const picked = options.choices
      .filter(choice => choice.rowIndex === rowIndex)
      .map(choice => ({
        field: choice.field,
        piece: options.answers.choice(spanChoiceKey(choice)),
      }))
      .filter(({ piece }) => piece !== noCandidate);
    if (!picked.length) return row;

    const { issues: _issues, ...transaction } = row;
    const chosen = { ...transaction, evidence: { ...transaction.evidence } };

    for (const { field, piece } of picked) {
      chosen.evidence[field] = piece;
      if (field === 'amount') chosen.amount = parseWon(piece);
      if (field === 'date') chosen.date = parseFullDate(piece);
    }

    return extractedReviewSchema.parse(
      prepareExtractionReview(extractedTransactionSchema.parse(chosen), options.text),
    );
  });
}
