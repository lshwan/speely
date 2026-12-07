import type { ChangeEvent } from 'react';
import { X } from 'lucide-react';
import {
  dashboardFontSchema,
  dashboardThemeSchema,
  dashboardWidgetLimit,
  widgetKindSchema,
  type Dashboard,
  type Widget,
} from '../../domain/contracts';
import { fontNames, themeNames } from '../../domain/design-labels';
import { newWidget } from '../../domain/templates';

const widgetKindLabels: Readonly<Record<Widget['kind'], string>> = Object.freeze({
  total: '합계',
  bars: '차트',
  calendar: '달력',
  receipt: '영수증',
  gauge: '예산',
  note: '메모',
  sticker: '스티커',
});

const fontSpecimen = '가나다';

/** Theme swatches, font specimens and new-widget controls shown while the diary is being edited. */
export function DesignToolbar({
  design,
  onChange,
  onClose,
}: {
  design: Dashboard;
  onChange: (next: Dashboard) => void;
  onClose: () => void;
}) {
  function handleWidgetAdd(event: ChangeEvent<HTMLSelectElement>) {
    const kind = widgetKindSchema.safeParse(event.target.value);
    if (!kind.success || design.widgets.length >= dashboardWidgetLimit) return;

    onChange({ ...design, widgets: [...design.widgets, newWidget(kind.data, '새로운 기록')] });
  }

  return (
    <div className="design-toolbar">
      <div className="choice-row" role="radiogroup" aria-label="테마">
        {dashboardThemeSchema.options.map(theme => (
          <label key={theme} className="choice theme-choice" title={themeNames[theme]}>
            <input
              type="radio"
              name="diary-theme"
              value={theme}
              aria-label={themeNames[theme]}
              checked={design.theme === theme}
              onChange={() => onChange({ ...design, theme })}
            />
            <span className={`swatch swatch-${theme}`} aria-hidden="true" />
          </label>
        ))}
      </div>
      <div className="choice-row" role="radiogroup" aria-label="글꼴">
        {dashboardFontSchema.options.map(font => (
          <label key={font} className="choice font-choice" title={fontNames[font]}>
            <input
              type="radio"
              name="diary-font"
              value={font}
              aria-label={fontNames[font]}
              checked={design.font === font}
              onChange={() => onChange({ ...design, font })}
            />
            <span className={`specimen font-${font}`} aria-hidden="true">
              {fontSpecimen}
            </span>
          </label>
        ))}
      </div>
      <label>
        요소 추가
        <select value="" onChange={handleWidgetAdd}>
          <option value="">선택하세요</option>
          {Object.entries(widgetKindLabels).map(([kind, label]) => (
            <option key={kind} value={kind}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <button aria-label="편집 닫기" onClick={onClose}>
        <X size={17} />
      </button>
    </div>
  );
}
