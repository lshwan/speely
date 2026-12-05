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

const receiptRowLimit = 8;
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

function sumBy(
  rows: ReadonlyArray<LedgerRow>,
  key: (row: LedgerRow) => string,
): Map<string, number> {
  const sums = new Map<string, number>();
  for (const row of rows) sums.set(key(row), (sums.get(key(row)) ?? 0) + signedWon(row));
  return sums;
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
  month?: string;
  days?: string[];
  gauge?: string;
  gaugePercent?: string;
};

function expectedWidget(
  widget: DiaryWidget,
  rows: ReadonlyArray<LedgerRow>,
  today: string,
): WidgetView {
  const filter = widget.filter ?? {};
  const selected = selectRows(rows, filter, today);
  const totalWon = selected.reduce((sum, row) => sum + signedWon(row), 0);
  const view = { kind: widget.kind, title: widget.title };

  switch (widget.kind) {
    case 'total':
      return {
        ...view,
        total: wonText(totalWon),
        summary: selected.length
          ? `${selected.length}건의 기록 · 분류 확인 ${selected.filter(row => row.status === 'suggested').length}건`
          : '첫 소비 기록을 기다리고 있어요',
      };
    case 'bars':
      return {
        ...view,
        bars: sorted([...sumBy(selected, label)].map(([name, sum]) => `${name}|${wonText(sum)}`)),
        barsLargestFirst: true,
      };
    case 'receipt':
      return {
        ...view,
        receiptRows:
          selected.length >= receiptRowLimit
            ? receiptRowLimit
            : sorted(
                selected.map(
                  row => `${row.merchant}|${row.date.slice(5)} · ${label(row)}|${amountText(row)}`,
                ),
              ),
        receiptNewestFirst: true,
        receiptTotal: wonText(totalWon),
      };
    case 'gauge': {
      const budgetWon = widget.budgetWon ?? newGaugeBudgetWon;
      return {
        ...view,
        gauge: `${wonText(totalWon)} / ${wonText(budgetWon)}`,
        gaugePercent: `${Math.round(Math.max(0, Math.min(100, (totalWon / budgetWon) * 100)))}%`,
      };
    }
    case 'calendar': {
      const shownMonth = (
        filter.period === 'all' ? today : periodRange(filter.period ?? 'this-month', today).from
      ).slice(0, 7);
      const days = [
        ...sumBy(
          selected.filter(row => row.date.startsWith(shownMonth)),
          row => String(Number(row.date.slice(8))),
        ),
      ];
      return {
        ...view,
        month: `${Number(shownMonth.slice(0, 4))}년 ${Number(shownMonth.slice(5))}월`,
        days: sorted(days.map(([day, sum]) => `${day}|${sum.toLocaleString('ko-KR')}`)),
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

function readDiary(page: Page): Promise<WidgetView[]> {
  return page.evaluate(limit => {
    const text = (element: Element | null | undefined) =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const isOrdered = (values: number[] | string[]) =>
      values.every((value, index) => index === 0 || values[index - 1] >= value);
    const amount = (value: string) => Number(value.replace(/[,원\s]/g, ''));

    return [...document.querySelectorAll('.diary-grid > article.widget')].map(article => {
      const kind =
        [...article.classList].find(name => name.startsWith('widget-'))?.slice('widget-'.length) ??
        '';
      const view = { kind, title: text(article.querySelector('h2')) };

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
            month: text(article.querySelector('.calendar-month')).replace(/ 작은 날들의 기록$/, ''),
            days: [...article.querySelectorAll('.calendar > div')]
              .filter(day => day.querySelector('small'))
              .map(day => `${text(day.querySelector('span'))}|${text(day.querySelector('small'))}`)
              .sort(),
          };
        default:
          return view;
      }
    });
  }, receiptRowLimit);
}

function listRow(row: LedgerRow, viewer: string): string {
  const recorder = row.recorder === viewer ? '나' : row.recorder;
  return `${row.merchant}|${row.date}|${recorder}|${row.cardHolder}|${row.spender}|${label(row)}${row.status === 'suggested' ? ' · 확인 전' : ''}|${amountText(row)}`;
}

function readList(page: Page): Promise<{ heading: string; rows: string[] }> {
  return page.evaluate(() => {
    const text = (element: Element | null) =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

    return {
      heading: text(document.querySelector('.panel-heading h2')),
      rows: [...document.querySelectorAll('.transaction-list .transaction')]
        .map(row => {
          const detail = text(row.querySelector('.transaction-detail small'));
          const people =
            / · ([^·]+?) 기록 · 카드: (.+) · 소비: (.+)$/.exec(detail)?.slice(1).join('|') ??
            detail;
          return `${text(row.querySelector('.transaction-detail strong'))}|${detail.slice(0, 10)}|${people}|${text(row.querySelector('.category-tag'))}|${text(row.querySelector('.transaction-amount'))}`;
        })
        .sort(),
    };
  });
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
          // The first select is the people editor's; the category one is labelled by merchant.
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
    await expect
      .poll(() => readDiary(page), { message: '나의 다이어리 widgets', timeout: viewTimeoutMs })
      .toEqual(
        (state.widgets ?? newDiaryWidgets).map(widget => expectedWidget(widget, state.rows, today)),
      );

    await openAppPage(page, 'transactions');
    await expect
      .poll(() => readList(page), { message: '소비 내역 rows', timeout: viewTimeoutMs })
      .toEqual({
        heading: `모든 소비 ${state.rows.length}건`,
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
