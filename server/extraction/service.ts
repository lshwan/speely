import { jevModel } from '../../domain/jev-model';
import { redactIdentifiers } from '../../domain/extraction/extraction';
import {
  applySpanChoices,
  batchUnits,
  extractionReadRequestSchema,
  extractionState,
  findSpanChoices,
  holdsMultiplePayments,
  lineUnits,
  multiplePaymentsKey,
  multiplePaymentsQuestion,
  readPaymentUnit,
  sectionUnit,
  spanChoiceQuestions,
  splitSegments,
  unitQuestions,
  unitText,
  type ExtractedReview,
  type PaymentUnit,
  type Segment,
} from '../../domain/extraction/jev-extraction';
import {
  columnQuestions,
  columnState,
  columnSuggestionRequestSchema,
  readColumnAnswers,
} from '../../domain/extraction/jev-table-mapping';
import type { TableMapping } from '../../domain/extraction/table-mapping';
import { ApiError } from '../api-errors';
import {
  JevUpstreamError,
  jevRequestTimeoutMs,
  type JevBudget,
  type JevClient,
} from '../model/jev-client';

const unavailableMessage =
  'Jev 읽기 서버를 준비 중이에요. 원문은 유지됩니다. 직접 입력하거나 나중에 다시 시도하세요.';
const failedMessage =
  'Jev로 내역을 읽지 못했어요. 원문은 유지됩니다. 잠시 후 다시 시도하거나 직접 입력하세요.';

type Section = { text: string; segments: readonly Segment[] };

type LineBatches = { units: PaymentUnit[]; batches: PaymentUnit[][] };

/** Line units, and the requests that ask about them: a line repeated word for word is asked once and read the same, so repeats reach the review as possible duplicates. */
function lineBatches(section: Section): LineBatches | { refusal: string } {
  const lines = lineUnits(section.text, section.segments);
  if ('refusal' in lines) return lines;

  const lineText = (unit: PaymentUnit) => unitText(section.text, section.segments, unit);
  const lineTexts = lines.units.map(lineText);
  const asked = lines.units.filter((unit, index) => lineTexts.indexOf(lineText(unit)) === index);
  return { units: lines.units, batches: batchUnits(asked) };
}

async function readLines(options: {
  section: Section;
  lines: LineBatches;
  budget: JevBudget;
  signal: AbortSignal;
  stillAuthorized: () => Promise<boolean>;
}): Promise<ExtractedReview[]> {
  const { text, segments } = options.section;
  const rowByLineText = new Map<string, ExtractedReview | null>();

  for (const batch of options.lines.batches) {
    if (!(await options.stillAuthorized())) throw new ApiError(401, '로그인이 만료되었습니다.');

    const answers = await options.budget.ask(
      {
        state: extractionState(text, segments),
        questions: Object.assign(
          {},
          ...batch.map((unit, unitIndex) => unitQuestions({ text, segments, unit, unitIndex })),
        ),
      },
      options.signal,
    );

    for (const [unitIndex, unit] of batch.entries())
      rowByLineText.set(
        unitText(text, segments, unit),
        readPaymentUnit({ text, segments, unit, unitIndex, answers }),
      );
  }

  return options.lines.units.flatMap(
    unit => rowByLineText.get(unitText(text, segments, unit)) ?? [],
  );
}

/** Reserve the optional span-choice request, or null when today's quota has no room left for it. */
async function reserveSpanChoice(jev: JevClient, userId: string): Promise<JevBudget | null> {
  try {
    return await jev.reserve(userId, 1, 'extraction');
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 429) return null;
    throw error;
  }
}

/** One optional request choosing inside spans that hold several values, asked once for rows read alike; when it cannot be made or fails, the rows keep those fields for manual entry. */
async function chooseInsideSpans(options: {
  jev: JevClient;
  userId: string;
  section: Section;
  rows: ExtractedReview[];
  signal: AbortSignal;
  stillAuthorized: () => Promise<boolean>;
}): Promise<ExtractedReview[]> {
  const { section, rows } = options;
  const rowKeys = rows.map(row => JSON.stringify(row));
  const distinctKeys = [...new Set(rowKeys)];
  const distinct = distinctKeys.map(key => rows[rowKeys.indexOf(key)]);
  const choices = findSpanChoices(distinct);
  if (!choices.length) return rows;
  if (!(await options.stillAuthorized())) throw new ApiError(401, '로그인이 만료되었습니다.');

  const budget = await reserveSpanChoice(options.jev, options.userId);
  if (!budget) return rows;

  try {
    const answers = await budget.ask(
      {
        state: extractionState(section.text, section.segments),
        questions: spanChoiceQuestions(distinct, choices),
      },
      options.signal,
    );

    const chosen = applySpanChoices({ text: section.text, rows: distinct, choices, answers });
    return rowKeys.map(key => chosen[distinctKeys.indexOf(key)]);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // The rows were read and paid for already; a failed refinement must not discard them.
    return rows;
  } finally {
    await budget.finish();
  }
}

/** Read one section with Jev: one request when it is a single payment, otherwise its lines. Text is redacted again here before it leaves. */
export async function readExtraction(options: {
  jev: JevClient;
  userId: string;
  input: unknown;
  stillAuthorized: () => Promise<boolean>;
}): Promise<{ model: string; transactions: ExtractedReview[] }> {
  const { text: received } = extractionReadRequestSchema.parse(options.input);
  if (!options.jev.configured()) throw new ApiError(503, unavailableMessage);

  const text = redactIdentifiers(received),
    section = { text, segments: splitSegments(text) },
    single = sectionUnit(section.segments),
    lines = lineBatches(section);

  if (!single && 'refusal' in lines) throw new ApiError(422, lines.refusal);
  const lineRequests = 'batches' in lines ? lines.batches.length : 0;

  const budget = await options.jev.reserve(
      options.userId,
      (single ? 1 : 0) + lineRequests,
      'extraction',
    ),
    signal = AbortSignal.timeout(jevRequestTimeoutMs);

  try {
    let transactions: ExtractedReview[] | null = null;

    if (single) {
      const answers = await budget.ask(
        {
          state: extractionState(text, section.segments),
          questions: {
            [multiplePaymentsKey]: multiplePaymentsQuestion,
            ...unitQuestions({ text, segments: section.segments, unit: single, unitIndex: 0 }),
          },
        },
        signal,
      );

      if (!holdsMultiplePayments(answers)) {
        const row = readPaymentUnit({
          text,
          segments: section.segments,
          unit: single,
          unitIndex: 0,
          answers,
        });
        transactions = row ? [row] : [];
      }
    }

    if (!transactions) {
      if ('refusal' in lines) throw new ApiError(422, lines.refusal);
      transactions = await readLines({
        section,
        lines,
        budget,
        signal,
        stillAuthorized: options.stillAuthorized,
      });
    }

    await budget.finish();
    const chosen = await chooseInsideSpans({
      jev: options.jev,
      userId: options.userId,
      section,
      rows: transactions,
      signal,
      stillAuthorized: options.stillAuthorized,
    });
    if (!(await options.stillAuthorized())) throw new ApiError(401, '로그인이 만료되었습니다.');
    return { model: jevModel, transactions: chosen };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // Never expose upstream bodies or source text.
    throw new ApiError(503, failedMessage);
  } finally {
    await budget.finish();
  }
}

/** Suggest merchant, amount and date columns from (redacted) header labels in one Jev request. */
export async function suggestTableColumns(options: {
  jev: JevClient;
  userId: string;
  input: unknown;
  stillAuthorized: () => Promise<boolean>;
}): Promise<{ model: string; mapping: TableMapping | null }> {
  const headers = columnSuggestionRequestSchema
    .parse(options.input)
    .headers.map(header => redactIdentifiers(header));
  if (!options.jev.configured())
    throw new ApiError(503, 'Jev 열 제안 서버를 준비 중이에요. 원문을 보고 열을 선택해 주세요.');
  const budget = await options.jev.reserve(options.userId, 1, 'columns');

  try {
    const answers = await budget.ask(
      { state: columnState(headers), questions: columnQuestions(headers) },
      AbortSignal.timeout(jevRequestTimeoutMs),
    );
    if (!(await options.stillAuthorized())) throw new ApiError(401, '로그인이 만료되었습니다.');
    return { model: jevModel, mapping: readMapping(headers, answers) };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, 'Jev 열 제안을 완료하지 못했어요. 원문을 보고 열을 선택해 주세요.');
  } finally {
    await budget.finish();
  }
}

function readMapping(
  headers: readonly string[],
  answers: Parameters<typeof readColumnAnswers>[1],
): TableMapping | null {
  try {
    return readColumnAnswers(headers, answers);
  } catch (error) {
    if (error instanceof JevUpstreamError) throw error;
    // A repeated, empty or ambiguous column choice is refused, never repaired.
    throw new ApiError(422, '열 제안을 확인하지 못했어요. 원문을 보고 열을 선택해 주세요.');
  }
}
