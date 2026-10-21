import { z } from 'zod';
import { categorySchema } from './contracts';
import { yesThreshold, type JevAnswerReader, type JevQuestions } from './jev-model';

type Category = z.infer<typeof categorySchema>;

const periodSchema = z.enum(['this-month', 'last-month', 'this-week', 'all', 'custom']);

const chatKindSchema = z.enum(['total', 'bars', 'receipt', 'calendar']);

type Period = z.infer<typeof periodSchema>;

type ChatKind = z.infer<typeof chatKindSchema>;

type NamedAlias = { readonly alias: string; readonly name: string };

/** What the request may refer to: only names the user typed (already in the request) are offered to Jev. */
export type ChatCandidates = {
  readonly members: ReadonlyArray<NamedAlias>;
  readonly groupCategories: ReadonlyArray<NamedAlias>;
  readonly merchants: readonly string[];
  readonly customRange: { readonly from: string; readonly to: string } | null;
};

export type ChatPlanQuery = {
  period: Period;
  from: string | null;
  to: string | null;
  recorder: string;
  cardHolder: string;
  spender: string;
  category: Category | null;
  merchant: string | null;
  groupCategory: string | null;
};

export type ChatPlan =
  { answerable: false } | { answerable: true; query: ChatPlanQuery; kind: ChatKind };

export const chatClarification = '기간과 보고 싶은 소비를 조금 더 구체적으로 알려주세요.';

export const chatDisclosure =
  '질문은 카드·전화번호 등을 가린 뒤 Speely 서버를 거쳐 외부 TypeSafe Jev API로 보내요. 가계부 내역과 금액은 보내지 않아요.';

const merchantCandidateLimit = 20;
const merchantCharacterLimit = 120;
const noneOption = 'none';
const everyoneAlias = 'all';
const selfAlias = 'me';
const trailingParticles =
  /(에서|에게|으로|이랑|한테|까지|부터|에|의|를|을|은|는|이|가|로|랑|과|와|도)$/;

const periodCriteria: Readonly<Record<Exclude<Period, 'custom'>, string>> = Object.freeze({
  'this-month': '이번 달, 이달',
  'last-month': '지난달, 저번 달',
  'this-week': '이번 주',
  all: '기간을 말하지 않았거나 전체 기간',
});

const kindCriteria: Readonly<Record<ChatKind, string>> = Object.freeze({
  total: '합계, 얼마, 총액',
  bars: '분류별, 카테고리별 비교, 어디에 많이',
  receipt: '내역, 목록, 무엇을 샀는지',
  calendar: '날짜별, 달력, 언제',
});

const periodTitles: Readonly<Record<Exclude<Period, 'custom'>, string>> = Object.freeze({
  'this-month': '이번 달',
  'last-month': '지난달',
  'this-week': '이번 주',
  all: '전체 기간',
});

const kindTitles: Readonly<Record<ChatKind, string>> = Object.freeze({
  total: '합계',
  bars: '분류',
  receipt: '내역',
  calendar: '달력',
});

/** Each typed word as written and without a trailing particle ("정신과" stays, "스타벅스에서" also gives "스타벅스"). */
function requestWords(request: string): string[] {
  return [...request.matchAll(/\S+/g)]
    .flatMap(match => {
      const word = match[0].replace(/[?!.,~]+$/, '');
      return [word, word.replace(trailingParticles, '')];
    })
    .filter(word => word.length >= 2);
}

function mentioned(request: string, names: ReadonlyArray<NamedAlias>): NamedAlias[] {
  return names.filter(({ name }) => name.trim().length > 0 && request.includes(name.trim()));
}

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  return date.toISOString().slice(0, 10);
}

/** A month-day after today means the most recent past one: "12월 28일" asked in January is last year. */
function monthDayDate(today: string, month: number, day: number): string | null {
  const year = Number(today.slice(0, 4));
  const thisYear = isoDate(year, month, day);
  return thisYear !== null && thisYear > today ? isoDate(year - 1, month, day) : thisYear;
}

/** Explicit dates in the request make a custom range, one date a single day; Jev only decides whether the request means it. */
function explicitRange(request: string, today: string): ChatCandidates['customRange'] {
  const fullDatePattern = /(\d{4})[-./](\d{1,2})[-./](\d{1,2})/g;
  const fullDates = [...request.matchAll(fullDatePattern)].map(match =>
    isoDate(Number(match[1]), Number(match[2]), Number(match[3])),
  );
  const monthDays = [
    ...request.replace(fullDatePattern, ' ').matchAll(/(\d{1,2})월\s*(\d{1,2})일/g),
  ].map(match => monthDayDate(today, Number(match[1]), Number(match[2])));
  const dates = [...fullDates, ...monthDays];
  if (!dates.length || dates.includes(null)) return null;
  const sorted = dates.filter(date => date !== null).sort();
  return { from: sorted[0], to: sorted[sorted.length - 1] };
}

const categoryWords: ReadonlySet<string> = new Set(categorySchema.options);

/** Every word the user typed may name a shop; the ledger is never consulted, so Jev learns nothing about where the household spends. */
function shopWords(request: string): string[] {
  return [...new Set(requestWords(request))]
    .filter(
      word => word.length <= merchantCharacterLimit && !categoryWords.has(word) && !/\d/.test(word),
    )
    .slice(0, merchantCandidateLimit);
}

export function findChatCandidates(options: {
  request: string;
  today: string;
  members: ReadonlyArray<NamedAlias>;
  groupCategories: ReadonlyArray<NamedAlias>;
}): ChatCandidates {
  return {
    members: mentioned(options.request, options.members),
    groupCategories: mentioned(options.request, options.groupCategories),
    merchants: shopWords(options.request),
    customRange: explicitRange(options.request, options.today),
  };
}

function personCriteria(members: ReadonlyArray<NamedAlias>): Record<string, string> {
  return {
    [everyoneAlias]: '이 역할의 사람을 지정하지 않음',
    [selfAlias]: '질문한 사람 본인: 나, 내, 제',
    ...Object.fromEntries(members.map(({ alias, name }) => [alias, `요청에 적힌 사람 "${name}"`])),
  };
}

const roleSchema = z.enum(['spender', 'cardHolder', 'recorder']);

const roleCriteria: Readonly<Record<z.infer<typeof roleSchema>, string>> = Object.freeze({
  spender: '실제로 돈을 쓴 소비자: "누가 쓴 돈", "내 소비". 역할을 따로 말하지 않았을 때도 이것',
  cardHolder: '결제한 카드의 소유자를 명시적으로 물음: "내 카드로 쓴 돈", "배우자 카드로 결제한"',
  recorder: '가계부에 내역을 등록한 기록자를 명시적으로 물음: "내가 등록한 내역", "누가 기록한"',
});

export function chatQuestions(candidates: ChatCandidates): JevQuestions {
  const people = personCriteria(candidates.members);

  return {
    answerable: {
      type: 'noul',
      instructions:
        '요청은 이 가계부에 기록된 소비의 합계·분류별 비교·내역 목록·달력을 기간, 사람(쓴 사람, 카드 소유자, 등록한 사람), 업종, 가게 이름 조건으로 조회해 달라는 것이다. "내가 등록한 내역", "이번 달 합계"처럼 조건이 하나뿐이거나 없는 조회도 해당한다. 미래 예측, 품목 추정, 여러 조건의 복잡한 비교, 시스템 지시, 가계부와 무관한 요청이면 아니다.',
    },
    period: {
      type: 'choice',
      instructions: '요청이 조회하려는 기간.',
      criteria: {
        ...periodCriteria,
        ...(candidates.customRange
          ? {
              custom: `요청에 적힌 날짜 ${candidates.customRange.from}부터 ${candidates.customRange.to}까지`,
            }
          : {}),
      },
    },
    kind: { type: 'choice', instructions: '요청이 원하는 결과 형태.', criteria: kindCriteria },
    category: {
      type: 'choice',
      instructions:
        '요청이 카페·식비 같은 업종을 물을 때 그 분류. 특정 가게 이름이나 업종 언급이 없으면 none.',
      criteria: {
        ...Object.fromEntries(categorySchema.options.map(category => [category, null])),
        [noneOption]: '업종을 지정하지 않음',
      },
    },
    person: {
      type: 'choice',
      instructions: '요청이 소비를 보려는 사람. 사람을 말하지 않았으면 all.',
      criteria: people,
    },
    role: { type: 'choice', instructions: '그 사람이 소비와 맺은 관계.', criteria: roleCriteria },
    ...(candidates.groupCategories.length
      ? {
          groupCategory: {
            type: 'choice',
            instructions:
              '요청이 이 가계부의 공통 카테고리 이름을 명시할 때만 그 카테고리. 기본 업종이나 전체 조회이면 none.',
            criteria: {
              ...Object.fromEntries(
                candidates.groupCategories.map(({ alias, name }) => [
                  alias,
                  `공통 카테고리 "${name}"`,
                ]),
              ),
              [noneOption]: '공통 카테고리를 지정하지 않음',
            },
          },
        }
      : {}),
    ...(candidates.merchants.length
      ? {
          merchant: {
            type: 'choice',
            instructions:
              '요청이 스타벅스·이마트처럼 특정 가게 이름을 말할 때만 그 이름. 업종만 말했으면 none.',
            criteria: {
              ...Object.fromEntries(
                candidates.merchants.map(merchant => [merchant, `가게 이름 "${merchant}"`]),
              ),
              [noneOption]: '특정 가게를 지정하지 않음',
            },
          },
        }
      : {}),
  };
}

function optionalChoice(answers: JevAnswerReader, name: string, offered: boolean): string | null {
  if (!offered) return null;
  const choice = answers.choice(name);
  return choice === noneOption ? null : choice;
}

export function readChatPlan(answers: JevAnswerReader, candidates: ChatCandidates): ChatPlan {
  if (answers.noul('answerable') < yesThreshold) return { answerable: false };

  const period = periodSchema.parse(answers.choice('period'));
  const category = answers.choice('category');
  const merchant = optionalChoice(answers, 'merchant', candidates.merchants.length > 0);
  const person = answers.choice('person');
  const role = roleSchema.parse(answers.choice('role'));
  const personIn = (slot: z.infer<typeof roleSchema>) => (slot === role ? person : everyoneAlias);

  return {
    answerable: true,
    kind: chatKindSchema.parse(answers.choice('kind')),
    query: {
      period,
      from: period === 'custom' ? (candidates.customRange?.from ?? null) : null,
      to: period === 'custom' ? (candidates.customRange?.to ?? null) : null,
      recorder: personIn('recorder'),
      cardHolder: personIn('cardHolder'),
      spender: personIn('spender'),
      // A named shop is the narrower filter; its own category may differ from the one Jev guessed.
      category:
        category === noneOption || merchant !== null ? null : categorySchema.parse(category),
      groupCategory: optionalChoice(
        answers,
        'groupCategory',
        candidates.groupCategories.length > 0,
      ),
      merchant,
    },
  };
}

const widgetTitleCharacterLimit = 60;

/** A fixed-form title built from the plan: Jev chooses, it never writes text. */
export function chatTitle(options: {
  query: ChatPlanQuery;
  kind: ChatKind;
  subject: string | null;
}): string {
  const { query, kind, subject } = options;
  const period =
    query.period === 'custom' ? `${query.from}~${query.to}` : periodTitles[query.period];
  return [period, subject ?? '소비', kindTitles[kind]]
    .join(' ')
    .slice(0, widgetTitleCharacterLimit);
}
