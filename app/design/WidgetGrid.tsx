import { useEffect, useState, type MouseEvent } from 'react';
import { ArrowLeft, ArrowRight, Palette, Trash2, Undo2 } from 'lucide-react';
import {
  dashboardWidgetLimit,
  type Dashboard,
  type Transaction,
  type Widget,
} from '../../domain/contracts';
import { widgetInk } from '../../domain/widget-ink';
import type { ScopeNames } from '../../domain/widget-figures';
import { WidgetBody } from './WidgetBody';

type WidgetGridProps = {
  design: Dashboard;
  rows: Transaction[];
  names: ScopeNames;
  editing: boolean;
  selectedId: string | null;
  onSelect: (widgetId: string) => void;
  onChange: (next: Dashboard) => void;
  onFocusWithin: (focused: HTMLElement) => void;
};

const undoWindowMs = 8000;

/** A deleted widget, and the diary's widget ids right after it left. */
type RemovedWidget = { widget: Widget; index: number; remainingIds: string };

function widgetIds(design: Dashboard): string {
  return design.widgets
    .map(widget => widget.id)
    .sort()
    .join(',');
}

/** Undo applies only to the diary the widget left, unchanged since apart from moves, while it has room. */
function canRestore(design: Dashboard, removed: RemovedWidget): boolean {
  return widgetIds(design) === removed.remainingIds && design.widgets.length < dashboardWidgetLimit;
}

/** The diary with `removed` back where it was, or unchanged when undo no longer applies. */
function withWidgetRestored(design: Dashboard, removed: RemovedWidget): Dashboard {
  if (!canRestore(design, removed)) return design;
  const index = Math.min(removed.index, design.widgets.length);
  return {
    ...design,
    widgets: [...design.widgets.slice(0, index), removed.widget, ...design.widgets.slice(index)],
  };
}

/** Offers the last deleted widget back for a few seconds. */
function UndoRemoval({ removed, onUndo }: { removed: RemovedWidget; onUndo: () => void }) {
  return (
    <div className="undo-bar">
      <Trash2 size={15} aria-hidden="true" />
      <span>‘{removed.widget.title}’ 삭제됨</span>
      <button className="secondary" onClick={onUndo}>
        <Undo2 size={15} aria-hidden="true" />
        되돌리기
      </button>
    </div>
  );
}

/** The diary's widgets, with move, delete and edit tools on each while editing. */
export function WidgetGrid({
  design,
  rows,
  names,
  editing,
  selectedId,
  onSelect,
  onChange,
  onFocusWithin,
}: WidgetGridProps) {
  function swapWidgets(from: number, to: number) {
    const widgets = [...design.widgets];
    [widgets[from], widgets[to]] = [widgets[to], widgets[from]];
    onChange({ ...design, widgets });
  }

  const [removed, setRemoved] = useState<RemovedWidget | null>(null);

  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(null), undoWindowMs);
    return () => clearTimeout(timer);
  }, [removed]);

  function removeWidget(widget: Widget, index: number) {
    const remaining = {
      ...design,
      widgets: design.widgets.filter(other => other.id !== widget.id),
    };
    onChange(remaining);
    setRemoved({ widget, index, remainingIds: widgetIds(remaining) });
  }

  function undoRemoval(last: RemovedWidget) {
    onChange(withWidgetRestored(design, last));
    setRemoved(null);
  }

  return (
    <>
      {editing && (
        // Mounted before its text so screen readers announce the deletion and its undo.
        <div className="undo-region" aria-live="polite">
          {removed && canRestore(design, removed) && (
            <UndoRemoval removed={removed} onUndo={() => undoRemoval(removed)} />
          )}
        </div>
      )}
      <div
        className={`diary-grid font-${design.font}`}
        onFocus={event => onFocusWithin(event.target)}
      >
        {design.widgets.map((widget, index) => (
          <article
            key={widget.id}
            className={`widget widget-${widget.kind} ink-${widgetInk(widget.color)} ${widget.width === 'full' ? 'full' : ''} ${selectedId === widget.id ? 'selected' : ''}`}
            style={{ backgroundColor: widget.color, transform: `rotate(${widget.rotation}deg)` }}
            onClick={() => editing && onSelect(widget.id)}
          >
            {editing && (
              <WidgetTools
                widget={widget}
                isFirst={index === 0}
                isLast={index === design.widgets.length - 1}
                isOnly={design.widgets.length === 1}
                onEdit={() => onSelect(widget.id)}
                onMoveForward={() => swapWidgets(index, index - 1)}
                onMoveBack={() => swapWidgets(index, index + 1)}
                onRemove={() => removeWidget(widget, index)}
              />
            )}
            <h2>{widget.title}</h2>
            <WidgetBody widget={widget} rows={rows} names={names} />
          </article>
        ))}
      </div>
    </>
  );
}

type WidgetToolsProps = {
  widget: Widget;
  isFirst: boolean;
  isLast: boolean;
  isOnly: boolean;
  onEdit: () => void;
  onMoveForward: () => void;
  onMoveBack: () => void;
  onRemove: () => void;
};

function WidgetTools({
  widget,
  isFirst,
  isLast,
  isOnly,
  onEdit,
  onMoveForward,
  onMoveBack,
  onRemove,
}: WidgetToolsProps) {
  const withoutSelectingCard = (action: () => void) => (event: MouseEvent) => {
    event.stopPropagation();
    action();
  };

  return (
    <div className="widget-tools">
      <button aria-label={`${widget.title} 편집`} onClick={withoutSelectingCard(onEdit)}>
        <Palette size={15} />
      </button>
      <button
        aria-label={`${widget.title} 앞으로 이동`}
        disabled={isFirst}
        onClick={withoutSelectingCard(onMoveForward)}
      >
        <ArrowLeft size={15} />
      </button>
      <button
        aria-label={`${widget.title} 뒤로 이동`}
        disabled={isLast}
        onClick={withoutSelectingCard(onMoveBack)}
      >
        <ArrowRight size={15} />
      </button>
      <button
        aria-label={`${widget.title} 삭제`}
        disabled={isOnly}
        onClick={withoutSelectingCard(onRemove)}
      >
        <Trash2 size={15} />
      </button>
    </div>
  );
}
