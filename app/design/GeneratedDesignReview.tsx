import type { Dashboard, Transaction } from '../../domain/contracts';
import { fontNames, themeNames } from '../../domain/design-labels';
import { widgetInk } from '../../domain/widget-ink';
import type { ScopeNames } from '../../domain/widget-figures';
import { WidgetBody } from './WidgetBody';

type GeneratedDesignReviewProps = {
  design: Dashboard;
  rows: Transaction[];
  names: ScopeNames;
  busy: boolean;
  onKeepEdits: () => void;
  onApply: () => void;
};

/** A generated design that arrived after hand edits, offered beside them. */
export function GeneratedDesignReview({
  design,
  rows,
  names,
  busy,
  onKeepEdits,
  onApply,
}: GeneratedDesignReviewProps) {
  return (
    <section className="panel generated-review" aria-label="생성 디자인 검토">
      <h2>생성 결과가 도착했어요</h2>
      <p>
        직접 편집한 화면을 유지하고 있어요. 생성 결과를 적용하면 현재 디자인 전체가 아래 미리보기로
        바뀝니다. 저장은 별도로 해야 해요.
      </p>
      <details>
        <summary>생성 디자인 미리보기</summary>
        <h3>{design.title}</h3>
        <p>
          {themeNames[design.theme]} · {fontNames[design.font]}
        </p>
        <div className={`diary-grid font-${design.font}`}>
          {design.widgets.map(widget => (
            <article
              key={widget.id}
              className={`preview-card ink-${widgetInk(widget.color)} ${widget.width === 'full' ? 'full' : ''}`}
              style={{
                backgroundColor: widget.color,
                transform: `rotate(${widget.rotation}deg)`,
              }}
            >
              <h2>{widget.title}</h2>
              <WidgetBody widget={widget} rows={rows} names={names} />
            </article>
          ))}
        </div>
      </details>
      <button className="secondary" disabled={busy} onClick={onKeepEdits}>
        현재 편집 유지
      </button>
      <button className="primary" disabled={busy} onClick={onApply}>
        생성 결과로 바꾸기
      </button>
    </section>
  );
}
