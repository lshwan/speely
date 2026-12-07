import type { SavedDashboard, Transaction } from '../../domain/contracts';
import { themeNames } from '../../domain/design-labels';
import { widgetInk } from '../../domain/widget-ink';
import { ConflictPanel } from '../ledger/ConflictPanel';
import type { DesignConflict } from './useDiaryDesign';
import type { ScopeNames } from '../../domain/widget-figures';
import { WidgetBody } from './WidgetBody';

type DesignConflictPanelProps = {
  conflict: DesignConflict;
  rows: Transaction[];
  names: ScopeNames;
  busy: boolean;
  hasUnconfirmedSave: boolean;
  onAcceptLatest: () => void;
  onSaveOver: (latest: SavedDashboard) => void;
  onRecheck: (conflictId: string) => void;
};

export function DesignConflictPanel({
  conflict,
  rows,
  names,
  busy,
  hasUnconfirmedSave,
  onAcceptLatest,
  onSaveOver,
  onRecheck,
}: DesignConflictPanelProps) {
  const { latest } = conflict;

  return (
    <ConflictPanel label="디자인 저장 충돌">
      <h2>다른 기기에서 디자인을 변경했어요</h2>
      <p>현재 편집은 유지됩니다. 최신 디자인을 확인한 뒤 사용할 내용을 선택하세요.</p>
      {latest ? (
        <>
          <details>
            <summary>서버 최신 디자인 미리보기</summary>
            <h3>{latest.document.title}</h3>
            <p>{themeNames[latest.document.theme]}</p>
            <div className={`diary-grid font-${latest.document.font}`}>
              {latest.document.widgets.map(widget => (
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
          <p>
            최신 디자인을 사용하면 현재 편집이 바뀝니다. 현재 편집으로 저장하면 미리본 서버 디자인
            전체를 대체합니다.
          </p>
          <button disabled={busy || hasUnconfirmedSave} onClick={onAcceptLatest}>
            최신 디자인 사용
          </button>
          <button disabled={busy} onClick={() => onSaveOver(latest)}>
            현재 편집으로 다시 저장
          </button>
        </>
      ) : (
        <>
          <p>최신 디자인을 불러오지 못했어요. 연결 후 다시 확인하세요.</p>
          <button disabled={busy} onClick={() => onRecheck(conflict.id)}>
            충돌 디자인 다시 확인
          </button>
        </>
      )}
    </ConflictPanel>
  );
}
