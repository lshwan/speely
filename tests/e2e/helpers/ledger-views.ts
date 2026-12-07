import { test, expect, type Page } from '@playwright/test';
import type { GroupCategory } from '../../../domain/contracts';

// Every view that depends on one ledger state, read off the screen and compared with what that state implies.
// The app's rules this follows (app/App.tsx WidgetBody, domain/ledger.ts summarize and selectShares, for one-month rows only):
// diary widgets count rows still waiting for review and subtract refunds; bars group by the label a row shows;
// the review inbox and its badge hold only the viewer's own unconfirmed rows. Same design as
// tests/device/helpers/ledger-views.ts, read from a browser page instead of a phone.

export type Category = GroupCategory['baseCategory'];

export type LedgerRow = {
  merchant: string;
  amountWon: number;
  date: string;
  category: Category;
  /** The shared category the row is filed under; the app shows its name instead of the base category. */
  sharedCategory?: string;
  status: 'confirmed' | 'suggested';
  /** The account name that recorded it. */
  recorder: string;
  /** Account names, or 미확인 when unset. */
  cardHolder: string;
  spender: string;
  refund?: true;
};

export type WidgetPeriod =
  'this-month' | 'last-month' | 'this-week' | 'all' | { from: string; to: string };

/** A widget's 조회 조건, with people named rather than identified. */
export type WidgetFilter = {
  period?: WidgetPeriod;
  recorder?: string;
  cardHolder?: string;
  spender?: string;
  category?: Category;
  sharedCategory?: string;
  merchant?: string;
};

export type DiaryWidget = {
  kind: 'total' | 'bars' | 'calendar' | 'receipt' | 'gauge' | 'note' | 'sticker';
  title: string;
  filter?: WidgetFilter;
  budgetWon?: number;
  /** What each figure is; a won sum unless set. */
  measure?: 'sum' | 'count';
  /** How many rows a receipt lists; 8 unless set. */
  receiptRows?: number;
  /** What a receipt's bottom line sums; the whole period unless set. */
  receiptTotal?: 'period' | 'listed';
};

export type LedgerState = {
  rows: ReadonlyArray<LedgerRow>;
  /** The diary's widgets in order; defaults to a new diary's. */
  widgets?: ReadonlyArray<DiaryWidget>;
  /** Shared categories that are archived: the review selector marks them (보관됨). */
  archivedSharedCategories?: ReadonlyArray<string>;
};

export type ViewOptions = {
  state: LedgerState;
  /** The signed-in account's name: 나 in the list, and whose rows the review inbox holds. */
  viewer: string;
  /** The page's clock when a test fixes it; widget periods follow this Seoul date. */
  now?: Date;
};

export const newDiaryWidgets: ReadonlyArray<DiaryWidget> = Object.freeze([
  { kind: 'total', title: '이번 달, 우리의 소비' },
  { kind: 'note', title: '이번 달의 작은 약속' },
  { kind: 'calendar', title: '하루하루 쌓이는 기록' },
  { kind: 'bars', title: '어디에 썼을까?' },
  { kind: 'receipt', title: '최근 소비 영수증' },
]);

const defaultReceiptRows = 8;
const newGaugeBudgetWon = 1000000;
const dayMs = 86400000;
const seoulCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const viewTimeoutMs = 15000;

export type AppPage = 'dashboard' | 'transactions' | 'review' | 'share' | 'chat' | 'settings';

const navigationNames: Record<AppPage, RegExp> = {
  dashboard: /^나의 다이어리$/,
  transactions: /^소비 내역$/,
  review: /^분류 확인(?: ?\d+)?$/,
  share: /^함께 쓰기$/,
  chat: /^소비 이야기$/,
  settings: /^설정( 열기)?$/,
};

const appPages: ReadonlyArray<AppPage> = [
  'dashboard',
  'transactions',
  'review',
  'share',
  'chat',
  'settings',
];

/** The Seoul calendar date of `now`, worked out apart from the app's own date code so a time-zone bug in it shows. */
export function seoulToday(now = new Date()): string {
  return seoulCalendar.format(now);
}

/** A manual record: confirmed when saved, and the recorder holds the card and spent it. */
export function recordedRow(
  recorder: string,
  record: {
    merchant: string;
    amountWon: number;
    category: Category;
    date?: string;
    sharedCategory?: string;
  },
): LedgerRow {
  return {
    date: seoulToday(),
    ...record,
    status: 'confirmed',
    recorder,
    cardHolder: recorder,
    spender: recorder,
  };
}

/** An imported or API-seeded row: waiting for review, with no card holder or spender yet. */
export function importedRow(
  recorder: string,
  row: {
    merchant: string;
    amountWon: number;
    category?: Category;
    date?: string;
    sharedCategory?: string;
  },
): LedgerRow {
  return {
    date: seoulToday(),
    category: '기타',
    ...row,
    status: 'suggested',
    recorder,
    cardHolder: '미확인',
    spender: '미확인',
  };
}

/** A refund linked to `original`: it carries the purchase's category and people. */
export function refundRow(
  original: LedgerRow,
  {
    amountWon,
    recorder = original.recorder,
    date = original.date,
  }: { amountWon: number; recorder?: string; date?: string },
): LedgerRow {
  return { ...original, amountWon, recorder, date, status: 'confirmed', refund: true };
}

function signedWon(row: LedgerRow): number {
  return row.refund ? -row.amountWon : row.amountWon;
}

function wonText(amountWon: number): string {
  return `${amountWon.toLocaleString('ko-KR')}원`;
}

function amountText(row: LedgerRow): string {
  return `${row.refund ? '-' : ''}${wonText(row.amountWon)}`;
}

function label(row: LedgerRow): string {
  return row.sharedCategory ?? row.category;
}

function shiftDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10);
}

function monthStart(today: string, monthOffset: number): string {
  const [year, month] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + monthOffset, 1)).toISOString().slice(0, 10);
}

/** The first and last Seoul dates a period covers; weeks start on Monday. */
function periodRange(period: WidgetPeriod, today: string): { from: string; to: string } {
  if (typeof period === 'object') return period;

  switch (period) {
    case 'all':
      return { from: '0000-01-01', to: '9999-12-31' };
    case 'this-month':
      return { from: monthStart(today, 0), to: shiftDays(monthStart(today, 1), -1) };
    case 'last-month':
      return { from: monthStart(today, -1), to: shiftDays(monthStart(today, 0), -1) };
    case 'this-week': {
      const daysSinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
      const monday = shiftDays(today, -daysSinceMonday);
      return { from: monday, to: shiftDays(monday, 6) };
    }
    default: {
      const unknownPeriod: never = period;
      throw new Error(`Unhandled widget period ${String(unknownPeriod)}`);
    }
  }
}

function selectRows(
  rows: ReadonlyArray<LedgerRow>,
  filter: WidgetFilter,
  today: string,
): LedgerRow[] {
  const { from, to } = periodRange(filter.period ?? 'this-month', today);

  return rows.filter(
    row =>
      row.date >= from &&
      row.date <= to &&
      (!filter.recorder || row.recorder === filter.recorder) &&
      (!filter.cardHolder || row.cardHolder === filter.cardHolder) &&
      (!filter.spender || row.spender === filter.spender) &&
      (!filter.category || row.category === filter.category) &&
      (!filter.sharedCategory || row.sharedCategory === filter.sharedCategory) &&
      (!filter.merchant ||
        row.merchant.toLocaleLowerCase().includes(filter.merchant.toLocaleLowerCase())),
  );
}

function sorted(values: ReadonlyArray<string>): string[] {
  return [...values].sort();
}

/** One widget as text: the parts a user reads, with row lists sorted because ties have no promised order. */
type WidgetView = {
  kind: string;
  title: string;
  total?: string;
  summary?: string;
  bars?: string[];
  barsLargestFirst?: boolean;
  receiptRows?: string[] | number;
  receiptNewestFirst?: boolean;
  receiptTotal?: string;
  receiptTotalLabel?: string;
  scope?: string;
  month?: string;
  days?: string[];
  gauge?: string;
  gaugePercent?: string;
};

function dateLabel(date: string): string {
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
}

function periodLabel(period: WidgetPeriod, today: string): string {
  const rangeEnd = (date: string) =>
    date.slice(0, 4) === today.slice(0, 4) ? dateLabel(date) : date;
  if (typeof period === 'object') return `${rangeEnd(period.from)}~${rangeEnd(period.to)}`;
  const labels: Record<typeof period, string> = {
    'this-month': '이번 달',
    'last-month': '지난달',
    'this-week': '이번 주',
    all: '전체 기간',
  };
  return labels[period];
}

/** The records a widget reads, in the words its kicker uses: period, then each filter. */
function scopeLabel(filter: WidgetFilter, today: string): string {
  return [
    periodLabel(filter.period ?? 'this-month', today),
    filter.sharedCategory ?? filter.category,
    filter.merchant && `'${filter.merchant}' 포함`,
    filter.recorder && `${filter.recorder} 기록`,
    filter.cardHolder && `${filter.cardHolder} 카드`,
    filter.spender && `${filter.spender} 소비`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function figureText(rows: ReadonlyArray<LedgerRow>, measure: 'sum' | 'count'): string {
  return measure === 'count'
    ? `${rows.length}건`
    : wonText(rows.reduce((sum, row) => sum + signedWon(row), 0));
}

function groupRows(
  rows: ReadonlyArray<LedgerRow>,
  key: (row: LedgerRow) => string,
): Map<string, LedgerRow[]> {
  const groups = new Map<string, LedgerRow[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return groups;
}

/** The newest rows a receipt lists; rows sharing the cut-off date would make the oracle guess, so they fail it. */
function listedReceiptRows(rows: ReadonlyArray<LedgerRow>, limit: number): LedgerRow[] {
  const newest = [...rows].sort((left, right) => right.date.localeCompare(left.date));
  const cutOff = newest[limit - 1]?.date;
  if (newest.length > limit && newest[limit]?.date === cutOff)
    throw new Error(
      `Receipt rows tie on ${cutOff} at the ${limit}-row cut-off; give them distinct dates`,
    );
  return newest.slice(0, limit);
}

function expectedWidget(
  widget: DiaryWidget,
  rows: ReadonlyArray<LedgerRow>,
  today: string,
): WidgetView {
  const filter = widget.filter ?? {};
  const selected = selectRows(rows, filter, today);
  const totalWon = selected.reduce((sum, row) => sum + signedWon(row), 0);
  const measure = widget.measure ?? 'sum';
  const measureName = measure === 'count' ? '건수' : '합계';
  const scope = scopeLabel(filter, today);
  const view = { kind: widget.kind, title: widget.title };

  switch (widget.kind) {
    case 'total':
      return {
        ...view,
        scope: `${scope} ${measureName}`,
        total: figureText(selected, measure),
        summary: selected.length
          ? `${selected.length}건의 기록 · 분류 확인 ${selected.filter(row => row.status === 'suggested').length}건`
          : '첫 소비 기록을 기다리고 있어요',
      };
    case 'bars':
      return {
        ...view,
        scope: `${scope} · 분류별 ${measureName}`,
        bars: sorted(
          [...groupRows(selected, label)].map(
            ([name, groupRowsOfName]) => `${name}|${figureText(groupRowsOfName, measure)}`,
          ),
        ),
        barsLargestFirst: true,
      };
    case 'receipt': {
      const limit = widget.receiptRows ?? defaultReceiptRows;
      const listed = listedReceiptRows(selected, limit);
      const sumsListed = widget.receiptTotal === 'listed';
      return {
        ...view,
        scope,
        receiptRows:
          selected.length >= limit
            ? limit
            : sorted(
                selected.map(
                  row => `${row.merchant}|${row.date.slice(5)} · ${label(row)}|${amountText(row)}`,
                ),
              ),
        receiptNewestFirst: true,
        receiptTotal: figureText(sumsListed ? listed : selected, 'sum'),
        receiptTotalLabel: sumsListed
          ? `위 ${listed.length}줄 합계`
          : `기간 전체 ${selected.length}건 합계`,
      };
    }
    case 'gauge': {
      const budgetWon = widget.budgetWon ?? newGaugeBudgetWon;
      return {
        ...view,
        scope: `${scope} 합계 / 예산`,
        gauge: `${wonText(totalWon)} / ${wonText(budgetWon)}`,
        gaugePercent: `${Math.round(Math.max(0, Math.min(100, (totalWon / budgetWon) * 100)))}%`,
      };
    }
    case 'calendar': {
      const shownMonth = (
        filter.period === 'all' ? today : periodRange(filter.period ?? 'this-month', today).from
      ).slice(0, 7);
      const days = [
        ...groupRows(
          selected.filter(row => row.date.startsWith(shownMonth)),
          row => String(Number(row.date.slice(8))),
        ),
      ];
      return {
        ...view,
        scope: `${scope} · 하루 ${measureName}`,
        month: `${Number(shownMonth.slice(0, 4))}년 ${Number(shownMonth.slice(5))}월`,
        days: sorted(
          days.map(([day, dayRows]) => `${day}|${figureText(dayRows, measure).replace(/원$/, '')}`),
        ),
      };
    }
    case 'note':
    case 'sticker':
      return view;
    default: {
      const unknownKind: never = widget.kind;
      throw new Error(`Unhandled widget kind ${String(unknownKind)}`);
    }
  }
}

/** Reads each widget; `receiptRowLimits` holds each article's row limit, by position. */
function readDiary(page: Page, receiptRowLimits: ReadonlyArray<number>): Promise<WidgetView[]> {
  return page.evaluate(limits => {
    const text = (element: Element | null | undefined) =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const isOrdered = (values: number[] | string[]) =>
      values.every((value, index) => index === 0 || values[index - 1] >= value);
    const amount = (value: string) => Number(value.replace(/[,원건\s]/g, ''));

    return [...document.querySelectorAll('.diary-grid > article.widget')].map((article, index) => {
      const limit = limits[index] ?? 0;
      const kind =
        [...article.classList].find(name => name.startsWith('widget-'))?.slice('widget-'.length) ??
        '';
      const scope = article.querySelector('.widget-kicker, .receipt-heading');
      const view = {
        kind,
        title: text(article.querySelector('h2')),
        ...(scope ? { scope: text(scope) } : {}),
      };

      switch (kind) {
        case 'total':
          return {
            ...view,
            total: text(article.querySelector('.big-money')),
            summary: text(article.querySelector('p.muted')),
          };
        case 'bars': {
          const bars = [...article.querySelectorAll('.bar-label')].map(bar => ({
            name: text(bar.querySelector('span')),
            amount: text(bar.querySelector('strong')),
          }));
          return {
            ...view,
            bars: bars.map(bar => `${bar.name}|${bar.amount}`).sort(),
            barsLargestFirst: isOrdered(bars.map(bar => amount(bar.amount))),
          };
        }
        case 'receipt': {
          const rows = [...article.querySelectorAll('.receipt-row')].map(row => ({
            merchant: row.querySelector('span')?.firstChild?.textContent?.trim() ?? '',
            detail: text(row.querySelector('small')),
            amount: text(row.querySelector('strong')),
          }));
          return {
            ...view,
            receiptRows:
              rows.length >= limit
                ? rows.length
                : rows.map(row => `${row.merchant}|${row.detail}|${row.amount}`).sort(),
            receiptNewestFirst: isOrdered(rows.map(row => row.detail.slice(0, 5))),
            receiptTotal: text(article.querySelector('.receipt-total strong')),
            receiptTotalLabel: text(article.querySelector('.receipt-total span')),
          };
        }
        case 'gauge':
          return {
            ...view,
            gauge: text(article.querySelector('.gauge p')),
            gaugePercent: text(article.querySelector('.gauge-circle span')),
          };
        case 'calendar':
          return {
            ...view,
            month: text(article.querySelector('.calendar-month')),
            days: [...article.querySelectorAll('.calendar > div')]
              .filter(day => day.querySelector('small'))
              .map(day => `${text(day.querySelector('span'))}|${text(day.querySelector('small'))}`)
              .sort(),
          };
        default:
          return view;
      }
    });
  }, receiptRowLimits);
}

function listRow(row: LedgerRow, viewer: string): string {
  const recorder = row.recorder === viewer ? '나' : row.recorder;
  return `${row.merchant}|${row.date}|${recorder}|${row.cardHolder}|${row.spender}|${label(row)}${row.status === 'suggested' ? ' · 확인 전' : ''}|${amountText(row)}`;
}

/** The rows of the month 소비 내역 shows, with the count its heading states. */
function readListMonth(page: Page): Promise<{ count: number; rows: string[] }> {
  return page.evaluate(() => {
    const text = (element: Element | null) =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const heading = text(document.querySelector('.month-heading h2'));

    return {
      count: Number(/(\d+)건$/.exec(heading)?.[1] ?? Number.NaN),
      rows: [...document.querySelectorAll('.transaction-list .transaction')].map(row => {
        const summary = text(row.querySelector('.people-summary'));
        const people =
          /^(.+?) 기록 · 카드: (.+) · 소비: (.+)$/.exec(summary)?.slice(1).join('|') ?? summary;
        const date = row.closest('.transaction-day')?.getAttribute('data-date') ?? '';
        return `${text(row.querySelector('.transaction-detail strong'))}|${date}|${people}|${text(row.querySelector('.category-tag'))}|${text(row.querySelector('.transaction-amount'))}`;
      }),
    };
  });
}

/** Every month 소비 내역 offers, from the earliest to the latest: the summed heading counts and all rows. */
async function readList(page: Page): Promise<{ count: number; rows: string[] }> {
  const earlier = page.getByRole('button', { name: '이전 달', exact: true });
  const later = page.getByRole('button', { name: '다음 달', exact: true });
  while (await earlier.isEnabled()) await earlier.click();

  const months = [await readListMonth(page)];
  while (await later.isEnabled()) {
    await later.click();
    months.push(await readListMonth(page));
  }

  return {
    count: months.reduce((total, month) => total + month.count, 0),
    rows: months.flatMap(month => month.rows).sort(),
  };
}

/** The merchants of every month 소비 내역 offers, sorted. */
export async function listedMerchants(page: Page): Promise<string[]> {
  const { rows } = await readList(page);
  return rows.map(row => row.split('|')[0]).sort();
}

function reviewRow(row: LedgerRow, archived: ReadonlySet<string>): string {
  const shown =
    row.sharedCategory && archived.has(row.sharedCategory)
      ? `${row.sharedCategory} (보관됨)`
      : label(row);
  return `${row.merchant}|${shown}|${amountText(row)}`;
}

function readReview(page: Page): Promise<{ heading: string; badge: string; rows: string[] }> {
  return page.evaluate(() => {
    const text = (element: Element | null | undefined) =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const reviewButton = [...document.querySelectorAll('.sidebar nav button')].find(
      button => text(button.querySelector('span')) === '분류 확인',
    );

    return {
      heading: text(document.querySelector('.panel-heading h2')),
      badge: text(reviewButton?.querySelector('b')),
      rows: [...document.querySelectorAll('.transaction-list .transaction')]
        .map(row => {
          const category = row.querySelector<HTMLSelectElement>('select[aria-label$=" 분류"]')
            ?.selectedOptions[0];
          return `${text(row.querySelector('.transaction-detail strong'))}|${text(category)}|${text(row.querySelector('.transaction-amount'))}`;
        })
        .sort(),
    };
  });
}

async function currentAppPage(page: Page): Promise<AppPage> {
  const className = (await page.locator('.app').getAttribute('class')) ?? '';
  const current = appPages.find(name => className.split(' ').includes(`page-${name}`));
  if (!current) throw new Error(`The app shell shows no known page: "${className}"`);
  return current;
}

export async function openAppPage(page: Page, target: AppPage): Promise<void> {
  await page
    .getByRole('button', { name: navigationNames[target] })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page.locator(`.app.page-${target}`)).toHaveCount(1);
}

/**
 * Asserts every view that depends on the ledger — each 나의 다이어리 widget, the 소비 내역 rows,
 * and the 분류 확인 badge and inbox — as `viewer` sees them, then returns to the page it started on.
 */
export async function expectLedgerViews(
  page: Page,
  { state, viewer, now = new Date() }: ViewOptions,
): Promise<void> {
  const today = seoulToday(now);
  const archived = new Set(state.archivedSharedCategories ?? []);
  const pending = state.rows.filter(row => row.status === 'suggested' && row.recorder === viewer);

  await test.step('every view of the ledger agrees', async () => {
    const startingPage = await currentAppPage(page);

    await openAppPage(page, 'dashboard');
    const widgets = state.widgets ?? newDiaryWidgets;
    const receiptRowLimits = widgets.map(widget => widget.receiptRows ?? defaultReceiptRows);
    await expect
      .poll(() => readDiary(page, receiptRowLimits), {
        message: '나의 다이어리 widgets',
        timeout: viewTimeoutMs,
      })
      .toEqual(widgets.map(widget => expectedWidget(widget, state.rows, today)));

    await openAppPage(page, 'transactions');
    await expect
      .poll(() => readList(page), { message: '소비 내역 rows', timeout: viewTimeoutMs })
      .toEqual({
        count: state.rows.length,
        rows: sorted(state.rows.map(row => listRow(row, viewer))),
      });

    await openAppPage(page, 'review');
    await expect
      .poll(() => readReview(page), {
        message: '분류 확인 badge and inbox',
        timeout: viewTimeoutMs,
      })
      .toEqual({
        heading: `확인할 내역 ${pending.length}건`,
        badge: pending.length ? String(pending.length) : '',
        rows: sorted(pending.map(row => reviewRow(row, archived))),
      });

    await openAppPage(page, startingPage);
  });
}
