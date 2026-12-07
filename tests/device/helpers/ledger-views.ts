import { expect } from '@playwright/test';
import type { Widget } from '../../../domain/contracts';
import { template } from '../../../domain/templates';
import { openTab } from './account-screens';
import type { Device } from './devices';
import { seoulToday, wonText } from './ledger-screens';
import { selectLedger } from './sharing-screens';

// Every view that depends on one ledger state, read off the screen and compared with what that state implies.
// The app's rules this follows (app/App.tsx WidgetBody, domain/ledger.ts summarize and selectShares, for one-month rows only):
// the diary widgets cover this Seoul month and count rows still waiting for review; refunds subtract;
// bars group by the label a row shows; the review inbox holds only the viewer's own unconfirmed rows.

export type LedgerRow = {
  merchant: string;
  amountWon: number;
  date: string;
  /** The label the app shows: a base category, or a shared category's name. */
  category: string;
  status: 'confirmed' | 'suggested';
  /** The account name that recorded it. */
  recorder: string;
  /** Names on the card holder and spender; both default to the recorder, as a new record does. 미확인 when unset. */
  cardHolder?: string;
  spender?: string;
  refund?: true;
};

type WidgetKind = Widget['kind'];

export type LedgerState = {
  rows: ReadonlyArray<LedgerRow>;
  /** The budget widget's budget, when the diary has one. */
  budgetWon?: number;
  /** The diary's widgets in any order; defaults to the new-diary template, plus the budget gauge when budgetWon is set. */
  widgets?: ReadonlyArray<WidgetKind>;
};

type DiaryView = {
  totalWon: string | null;
  recordSummary: string | null;
  bars: string[] | null;
  receiptRows: string[] | null;
  receiptTotal: string | null;
  calendarDays: string[] | null;
  budget: string | null;
};

type ListView = { count: number; rows: string[] };

type ReviewView = { heading: string; badge: string; merchants: string[] };

const receiptRowLimit = 8;
const templateWidgets: ReadonlyArray<WidgetKind> = Object.freeze(
  template('paper').widgets.map(widget => widget.kind),
);
const viewTimeoutMs = 15000;

function signedWon(row: LedgerRow): number {
  return row.refund ? -row.amountWon : row.amountWon;
}

function amountText(row: LedgerRow): string {
  return `${row.refund ? '-' : ''}${wonText(row.amountWon)}`;
}

function sumBy(
  rows: ReadonlyArray<LedgerRow>,
  key: (row: LedgerRow) => string,
): Map<string, number> {
  const sums = new Map<string, number>();
  for (const row of rows) sums.set(key(row), (sums.get(key(row)) ?? 0) + signedWon(row));
  return sums;
}

function recordSummary(monthRows: ReadonlyArray<LedgerRow>): string {
  if (!monthRows.length) return '첫 소비 기록을 기다리고 있어요';
  return `${monthRows.length}건의 기록 · 분류 확인 ${monthRows.filter(row => row.status === 'suggested').length}건`;
}

function expectedDiary(state: LedgerState, widgets: ReadonlySet<string>): DiaryView {
  const month = seoulToday().slice(0, 7);
  const monthRows = state.rows.filter(row => row.date.startsWith(month));
  const total = monthRows.reduce((sum, row) => sum + signedWon(row), 0);
  const receiptRows =
    monthRows.length <= receiptRowLimit
      ? monthRows.map(row => `${row.merchant}|${amountText(row)}`).toSorted()
      : null;
  return {
    totalWon: widgets.has('total') ? total.toLocaleString('ko-KR') : null,
    recordSummary: widgets.has('total') ? recordSummary(monthRows) : null,
    bars: widgets.has('bars')
      ? [...sumBy(monthRows, row => row.category)]
          .map(([label, sum]) => `${label}|${wonText(sum)}`)
          .toSorted()
      : null,
    receiptRows: widgets.has('receipt') ? receiptRows : null,
    receiptTotal: widgets.has('receipt') ? wonText(total) : null,
    calendarDays: widgets.has('calendar')
      ? [...sumBy(monthRows, row => String(Number(row.date.slice(8))))]
          .map(([day, sum]) => `${day}|${sum.toLocaleString('ko-KR')}`)
          .toSorted()
      : null,
    budget:
      widgets.has('gauge') && state.budgetWon !== undefined
        ? `${wonText(total)} / ${wonText(state.budgetWon)}`
        : null,
  };
}

async function readDiary(
  device: Device,
  { receiptRows }: { receiptRows: boolean },
): Promise<DiaryView> {
  return device.page().evaluate(readReceiptRows => {
    const text = (element: Element | null) =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const widget = (kind: string) => document.querySelector(`.diary-grid .widget-${kind}`);
    const total = widget('total');
    const bars = widget('bars');
    const receipt = widget('receipt');
    const calendar = widget('calendar');
    const gauge = widget('gauge');
    return {
      totalWon: total ? text(total.querySelector('.big-money')).replace(/원$/, '') : null,
      recordSummary: total ? text(total.querySelector('p.muted')) : null,
      bars: bars
        ? [...bars.querySelectorAll('.bar-label')]
            .map(
              label =>
                `${text(label.querySelector('span'))}|${text(label.querySelector('strong'))}`,
            )
            .toSorted()
        : null,
      receiptRows:
        receipt && readReceiptRows
          ? [...receipt.querySelectorAll('.receipt-row')]
              .map(
                row =>
                  `${row.querySelector('span')?.firstChild?.textContent?.trim() ?? ''}|${text(row.querySelector('strong'))}`,
              )
              .toSorted()
          : null,
      receiptTotal: receipt ? text(receipt.querySelector('.receipt-total strong')) : null,
      calendarDays: calendar
        ? [...calendar.querySelectorAll('.calendar > div')]
            .filter(day => day.querySelector('small'))
            .map(day => `${text(day.querySelector('span'))}|${text(day.querySelector('small'))}`)
            .toSorted()
        : null,
      budget: gauge ? text(gauge.querySelector('p')) : null,
    };
  }, receiptRows);
}

function expectedWidgets(state: LedgerState): string[] {
  if (state.widgets) return state.widgets.toSorted();
  return [...templateWidgets, ...(state.budgetWon === undefined ? [] : ['gauge'])].toSorted();
}

async function readWidgets(device: Device): Promise<string[]> {
  const kinds = await device
    .page()
    .locator('.diary-grid .widget')
    .evaluateAll(widgets =>
      widgets.map(
        widget =>
          [...widget.classList].find(name => name.startsWith('widget-'))?.slice('widget-'.length) ??
          '',
      ),
    );
  return kinds.toSorted();
}

/** The rows of the month 소비 내역 shows, with the count its heading states. */
async function readListMonth(device: Device): Promise<ListView> {
  return device.page().evaluate(() => {
    const text = (element: Element | null) =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const heading = text(document.querySelector('.month-heading h2'));
    return {
      count: Number(/(\d+)건$/.exec(heading)?.[1] ?? Number.NaN),
      rows: [...document.querySelectorAll('.transaction')].map(row => {
        const summary = text(row.querySelector('.people-summary'));
        const people =
          /^(.+?) 기록 · 카드: (.+) · 소비: (.+)$/.exec(summary)?.slice(1).join('|') ?? summary;
        const date = row.closest('.transaction-day')?.getAttribute('data-date') ?? '';
        return `${text(row.querySelector('.transaction-detail strong'))}|${date}|${people}|${text(row.querySelector('.category-tag'))}|${text(row.querySelector('.transaction-amount'))}`;
      }),
    };
  });
}

/** Steps 소비 내역 one month and waits until its heading names the new month. */
async function stepMonth(device: Device, step: '이전 달' | '다음 달'): Promise<void> {
  const heading = device.page().locator('.month-heading h2');
  const before = (await heading.textContent()) ?? '';
  await device.press(device.page().getByRole('button', { name: step, exact: true }));
  await expect(heading).not.toHaveText(before);
}

/** Every month 소비 내역 offers, from the earliest to the latest: the summed heading counts and all rows. */
async function readList(device: Device): Promise<ListView> {
  const earlier = device.page().getByRole('button', { name: '이전 달', exact: true });
  const later = device.page().getByRole('button', { name: '다음 달', exact: true });
  while (await earlier.isEnabled()) await stepMonth(device, '이전 달');

  const months = [await readListMonth(device)];
  while (await later.isEnabled()) {
    await stepMonth(device, '다음 달');
    months.push(await readListMonth(device));
  }

  return {
    count: months.reduce((total, month) => total + month.count, 0),
    rows: months.flatMap(month => month.rows).toSorted(),
  };
}

async function readReview(device: Device): Promise<ReviewView> {
  return device.page().evaluate(() => {
    const text = (element: Element | null) =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const badges = [...document.querySelectorAll('button')].filter(
      button =>
        button.querySelector('span')?.textContent === '분류 확인' && button.getClientRects().length,
    );
    return {
      heading: text(document.querySelector('.panel-heading h2')),
      badge: text(badges[0]?.querySelector('b') ?? null),
      merchants: [...document.querySelectorAll('.transaction .transaction-detail strong')]
        .map(text)
        .toSorted(),
    };
  });
}

function listRow(row: LedgerRow, viewer: string): string {
  const recorder = row.recorder === viewer ? '나' : row.recorder;
  const people = `${recorder}|${row.cardHolder ?? row.recorder}|${row.spender ?? row.recorder}`;
  return `${row.merchant}|${row.date}|${people}|${row.category}${row.status === 'suggested' ? ' · 확인 전' : ''}|${amountText(row)}`;
}

/** A manual record: confirmed when saved. */
export function recordedRow(
  recorder: string,
  record: { merchant: string; amountWon: number; category: string; date?: string },
): LedgerRow {
  return {
    merchant: record.merchant,
    amountWon: record.amountWon,
    date: record.date ?? seoulToday(),
    category: record.category,
    status: 'confirmed',
    recorder,
  };
}

/** A table row imported without Jev or a rule: 기타 and waiting for review, with no card holder or spender. */
export function importedRow(
  recorder: string,
  row: { merchant: string; amountWon: number; date?: string },
): LedgerRow {
  return {
    merchant: row.merchant,
    amountWon: row.amountWon,
    date: row.date ?? seoulToday(),
    category: '기타',
    status: 'suggested',
    recorder,
    cardHolder: '미확인',
    spender: '미확인',
  };
}

/** Check the diary widgets, 소비 내역 and 분류 확인 on one device against the ledger state, as `viewer` sees it. */
export async function expectLedgerViews(
  device: Device,
  { state, viewer }: { state: LedgerState; viewer: string },
): Promise<void> {
  await openTab(device, '나의 다이어리');
  const widgets = expectedWidgets(state);
  await expect
    .poll(() => readWidgets(device), {
      message: `${device.name} diary widget kinds`,
      timeout: viewTimeoutMs,
    })
    .toEqual(widgets);
  const diary = expectedDiary(state, new Set(widgets));
  await expect
    .poll(() => readDiary(device, { receiptRows: diary.receiptRows !== null }), {
      message: `${device.name} diary widgets`,
      timeout: viewTimeoutMs,
    })
    .toEqual(diary);

  await openTab(device, '소비 내역');
  await expect
    .poll(() => readList(device), { message: `${device.name} 소비 내역`, timeout: viewTimeoutMs })
    .toEqual({
      count: state.rows.length,
      rows: state.rows.map(row => listRow(row, viewer)).toSorted(),
    });

  const pending = state.rows.filter(row => row.status === 'suggested' && row.recorder === viewer);
  await openTab(device, '분류 확인');
  await expect
    .poll(() => readReview(device), { message: `${device.name} 분류 확인`, timeout: viewTimeoutMs })
    .toEqual({
      heading: `확인할 내역 ${pending.length}건`,
      badge: pending.length ? String(pending.length) : '',
      merchants: pending.map(row => row.merchant).toSorted(),
    });
}

type BothDevicesExpectation = {
  state: LedgerState;
  viewer: string;
  observerViewer?: string;
  /** The ledger the observer shows after its restart, when it belongs to more than one: the phone starts on its first. */
  observerLedgerId?: string;
};

/** Check the device that made the change as it is, then the other one after it starts again and loads the ledger. */
export async function expectLedgerViewsOnBoth(
  { actor, observer }: { actor: Device; observer: Device },
  { state, viewer, observerViewer = viewer, observerLedgerId }: BothDevicesExpectation,
): Promise<void> {
  await expectLedgerViews(actor, { state, viewer });
  await observer.restart();
  if (observerLedgerId) await selectLedger(observer, observerLedgerId);
  await expectLedgerViews(observer, { state, viewer: observerViewer });
}
