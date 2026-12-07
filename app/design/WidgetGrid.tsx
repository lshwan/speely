import type { MouseEvent } from 'react';
import { ArrowLeft, ArrowRight, Palette, X } from 'lucide-react';
import type { Dashboard, Transaction, Widget } from '../../domain/contracts';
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

  function removeWidget(widgetId: string) {
    onChange({ ...design, widgets: design.widgets.filter(widget => widget.id !== widgetId) });
  }

  return (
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
              onRemove={() => removeWidget(widget.id)}
            />
          )}
          <h2>{widget.title}</h2>
          <WidgetBody widget={widget} rows={rows} names={names} />
        </article>
      ))}
    </div>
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
        <X size={15} />
      </button>
    </div>
  );
}
