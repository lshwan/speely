import { Fragment, type ReactNode } from 'react';
import type { GroupCategory, Transaction, Widget } from '../../domain/contracts';
import { bounds, selectShares, summarize, seoulDate, type LedgerShare } from '../../domain/ledger';
import {
  dailyFigures,
  groupFigures,
  measureLabels,
  receiptFigures,
  widgetDefinition,
  widgetScopeLabel,
  type ScopeNames,
  type WidgetDefinition,
  type WidgetMeasure,
} from '../../domain/widget-figures';
import { categoryLabel } from '../ledger/CategorySelect';

const won = (amountWon: number) => `${amountWon.toLocaleString('ko-KR')}원`;

type ThousandsChunk = { offset: number; text: string };

/** A won amount cut after each thousands separator, so a narrow day cell can wrap it there. */
function splitAtThousandsSeparators(amountWon: number): ThousandsChunk[] {
  return [...amountWon.toLocaleString('ko-KR').matchAll(/[^,]+,?/g)].map(match => ({
    offset: match.index,
    text: match[0],
  }));
}

type WidgetBodyProps = {
  widget: Widget;
  rows: Transaction[];
  names: ScopeNames;
};

type KindBodyProps = {
  widget: Widget;
  shares: LedgerShare[];
  definition: WidgetDefinition;
  scope: string;
  groupCategories: readonly GroupCategory[];
  now: Date;
};

function figureText(figure: number, measure: WidgetMeasure): string {
  return measure === 'count' ? `${figure.toLocaleString('ko-KR')}건` : won(figure);
}

function TotalBody({ shares, definition, scope }: KindBodyProps) {
  const stats = summarize(shares);
  const figure = definition.measure === 'count' ? stats.count : stats.total;

  return (
    <>
      <span className="widget-kicker">
        {scope} {measureLabels[definition.measure]}
      </span>
      <div className="big-money">
        {figure.toLocaleString('ko-KR')}
        <small>{definition.measure === 'count' ? '건' : '원'}</small>
      </div>
      <p className="muted">
        {stats.count
          ? `${stats.count}건의 기록 · 분류 확인 ${stats.pending}건`
          : '첫 소비 기록을 기다리고 있어요'}
      </p>
    </>
  );
}

function NoteBody({ widget }: KindBodyProps) {
  return <p className="note-content">{widget.content || '여기에 나만의 이야기를 적어보세요.'}</p>;
}

function StickerBody({ widget }: KindBodyProps) {
  return <div className="sticker-content">{widget.content || '✿'}</div>;
}

function ReceiptBody({ shares, definition, scope, groupCategories }: KindBodyProps) {
  const receipt = receiptFigures(shares, definition);

  return (
    <div className="receipt">
      <div className="receipt-heading">{scope}</div>
      {receipt.lines.length ? (
        receipt.lines.map(share => (
          <div className="receipt-row" key={`${share.transaction.id}:${share.date}`}>
            <span>
              {share.transaction.merchant}
              <small>
                {share.date.slice(5)} · {categoryLabel(share.transaction, groupCategories)}
                {share.installment &&
                  ` · 할부 ${share.installment.month}/${share.installment.months}`}
              </small>
            </span>
            <strong>
              {share.amountWon < 0 ? '-' : ''}
              {won(Math.abs(share.amountWon))}
            </strong>
          </div>
        ))
      ) : (
        <p className="empty-small">소비를 가져오면 영수증이 채워져요.</p>
      )}
      <div className="receipt-total">
        <span>{receipt.totalLabel}</span>
        <strong>{won(receipt.totalWon)}</strong>
      </div>
      <div className="barcode" aria-hidden="true" />
    </div>
  );
}

function BarsBody({ shares, definition, scope, groupCategories }: KindBodyProps) {
  const groups = groupFigures(shares, {
    measure: definition.measure,
    keyOf: share => share.transaction.groupCategoryId ?? share.transaction.category,
    labelOf: share => categoryLabel(share.transaction, groupCategories),
  });
  const largest = Math.max(...groups.map(group => Math.abs(group.figure)), 1);

  return (
    <div className="bars">
      <span className="widget-kicker">
        {scope} · 분류별 {measureLabels[definition.measure]}
      </span>
      {groups.length ? (
        groups.map(group => (
          <div key={group.key}>
            <div className="bar-label">
              <span>{group.label}</span>
              <strong>{figureText(group.figure, definition.measure)}</strong>
            </div>
            <div className="bar-track">
              <div style={{ width: `${(Math.abs(group.figure) / largest) * 100}%` }} />
            </div>
          </div>
        ))
      ) : (
        <p className="empty-small">
          내역을 분류하면
          <br />
          소비의 모양이 보여요.
        </p>
      )}
    </div>
  );
}

function GaugeBody({ widget, shares, scope }: KindBodyProps) {
  const { total } = summarize(shares);
  const percent = Math.max(0, Math.min(100, (total / (widget.budget ?? 1)) * 100));

  return (
    <div className="gauge">
      <span className="widget-kicker">{scope} 합계 / 예산</span>
      <div
        className="gauge-circle"
        style={{ background: `conic-gradient(#78896d ${percent}%, #e6e4dc 0)` }}
      >
        <span>
          {Math.round(percent)}
          <small>%</small>
        </span>
      </div>
      <p>
        {won(total)} / {won(widget.budget ?? 0)}
      </p>
    </div>
  );
}

function CalendarBody({ widget, shares, definition, scope, now }: KindBodyProps) {
  const today = seoulDate(now);
  const [from] = bounds(widget.query, now);
  const date = widget.query.period === 'all' ? today : from;
  const byDay = dailyFigures(shares, definition.measure);

  const [year, month] = date.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();

  return (
    <>
      <div className="calendar-month">
        {year}년 {month}월
      </div>
      <span className="widget-kicker">
        {scope} · 하루 {measureLabels[definition.measure]}
      </span>
      <div className="calendar">
        {['일', '월', '화', '수', '목', '금', '토'].map(dayName => (
          <span className="day-name" key={dayName}>
            {dayName}
          </span>
        ))}
        {Array.from({ length: start }, (_, i) => (
          <span key={`blank${i}`} />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const key = `${year}-${String(month).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`;
          const figure = byDay[key];

          return (
            <div className={key === today ? 'today' : ''} key={key}>
              <span>{i + 1}</span>
              {figure !== undefined && (
                <small>
                  {definition.measure === 'count'
                    ? `${figure}건`
                    : splitAtThousandsSeparators(figure).map(chunk => (
                        <Fragment key={chunk.offset}>
                          {chunk.text}
                          <wbr />
                        </Fragment>
                      ))}
                </small>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

const widgetBodies: Readonly<Record<Widget['kind'], (props: KindBodyProps) => ReactNode>> =
  Object.freeze({
    total: TotalBody,
    bars: BarsBody,
    calendar: CalendarBody,
    receipt: ReceiptBody,
    gauge: GaugeBody,
    note: NoteBody,
    sticker: StickerBody,
  });

/** A widget's figures, read from its own definition: the records its query selects and how it measures them. */
export function WidgetBody({ widget, rows, names }: WidgetBodyProps) {
  const KindBody = widgetBodies[widget.kind];
  const now = new Date();

  return (
    <KindBody
      widget={widget}
      shares={selectShares(rows, widget.query)}
      definition={widgetDefinition(widget)}
      scope={widgetScopeLabel(widget.query, names, seoulDate(now))}
      groupCategories={names.groupCategories}
      now={now}
    />
  );
}
