import { Fragment, type ReactNode } from 'react';
import type { GroupCategory, Transaction, Widget } from '../../domain/contracts';
import { bounds, selectShares, summarize, seoulDate, type LedgerShare } from '../../domain/ledger';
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
  groupCategories: GroupCategory[];
};

type KindBodyProps = {
  widget: Widget;
  shares: LedgerShare[];
  stats: ReturnType<typeof summarize>;
  groupCategories: GroupCategory[];
};

function TotalBody({ stats }: KindBodyProps) {
  return (
    <>
      <span className="widget-kicker">TOTAL SPENT</span>
      <div className="big-money">
        {stats.total.toLocaleString('ko-KR')}
        <small>원</small>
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

function ReceiptBody({ shares, stats, groupCategories }: KindBodyProps) {
  return (
    <div className="receipt">
      <div className="receipt-heading">LITTLE MOMENTS, LITTLE SPENDS</div>
      {shares.length ? (
        [...shares]
          .sort((a, b) => b.date.localeCompare(a.date))
          .slice(0, 8)
          .map(share => (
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
        <span>TOTAL</span>
        <strong>{won(stats.total)}</strong>
      </div>
      <div className="barcode" />
      <span className="receipt-footer">THANK YOU FOR YOUR LITTLE RECORDS</span>
    </div>
  );
}

function BarsBody({ shares, groupCategories }: KindBodyProps) {
  const grouped = new Map<string, { label: string; amount: number }>();

  for (const { transaction, amountWon } of shares) {
    const key = transaction.groupCategoryId ?? transaction.category;

    grouped.set(key, {
      label: categoryLabel(transaction, groupCategories),
      amount: (grouped.get(key)?.amount ?? 0) + amountWon,
    });
  }

  const entries = [...grouped].sort((a, b) => b[1].amount - a[1].amount);
  const max = Math.max(...entries.map(([, value]) => Math.abs(value.amount)), 1);

  return (
    <div className="bars">
      {entries.length ? (
        entries.map(([key, value]) => (
          <div key={key}>
            <div className="bar-label">
              <span>{value.label}</span>
              <strong>{won(value.amount)}</strong>
            </div>
            <div className="bar-track">
              <div style={{ width: `${(Math.abs(value.amount) / max) * 100}%` }} />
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

function GaugeBody({ widget, stats }: KindBodyProps) {
  const percent = Math.max(0, Math.min(100, (stats.total / (widget.budget ?? 1)) * 100));

  return (
    <div className="gauge">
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
        {won(stats.total)} / {won(widget.budget ?? 0)}
      </p>
    </div>
  );
}

function CalendarBody({ widget, stats }: KindBodyProps) {
  const [from] = bounds(widget.query, new Date());
  const date = widget.query.period === 'all' ? seoulDate(new Date()) : from;

  const [year, month] = date.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();

  return (
    <>
      <div className="calendar-month">
        {year}년 {month}월 <span>작은 날들의 기록</span>
      </div>
      <div className="calendar">
        {['일', '월', '화', '수', '목', '금', '토'].map(d => (
          <span className="day-name" key={d}>
            {d}
          </span>
        ))}
        {Array.from({ length: start }, (_, i) => (
          <span key={`blank${i}`} />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const key = `${year}-${String(month).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`;

          return (
            <div className={key === seoulDate(new Date()) ? 'today' : ''} key={key}>
              <span>{i + 1}</span>
              {stats.byDay[key] !== undefined && (
                <small>
                  {splitAtThousandsSeparators(stats.byDay[key]).map(chunk => (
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

export function WidgetBody({ widget, rows, groupCategories }: WidgetBodyProps) {
  const shares = selectShares(rows, widget.query);
  const KindBody = widgetBodies[widget.kind];

  return (
    <KindBody
      widget={widget}
      shares={shares}
      stats={summarize(shares)}
      groupCategories={groupCategories}
    />
  );
}
