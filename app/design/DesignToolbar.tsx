import type { ChangeEvent } from 'react';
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

/** Theme, font and new-widget controls shown while the diary is being edited. */
export function DesignToolbar({
  design,
  onChange,
  onClose,
}: {
  design: Dashboard;
  onChange: (next: Dashboard) => void;
  onClose: () => void;
}) {
  function handleThemeChange(event: ChangeEvent<HTMLSelectElement>) {
    const theme = dashboardThemeSchema.safeParse(event.target.value);
    if (theme.success) onChange({ ...design, theme: theme.data });
  }

  function handleFontChange(event: ChangeEvent<HTMLSelectElement>) {
    const font = dashboardFontSchema.safeParse(event.target.value);
    if (font.success) onChange({ ...design, font: font.data });
  }

  function handleWidgetAdd(event: ChangeEvent<HTMLSelectElement>) {
    const kind = widgetKindSchema.safeParse(event.target.value);
    if (!kind.success || design.widgets.length >= dashboardWidgetLimit) return;

    onChange({ ...design, widgets: [...design.widgets, newWidget(kind.data, '새로운 기록')] });
  }

  return (
    <div className="design-toolbar">
      <label>
        테마
        <select value={design.theme} onChange={handleThemeChange}>
          {Object.entries(themeNames).map(([theme, label]) => (
            <option key={theme} value={theme}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        글꼴
        <select value={design.font} onChange={handleFontChange}>
          {Object.entries(fontNames).map(([font, label]) => (
            <option key={font} value={font}>
              {label}
            </option>
          ))}
        </select>
      </label>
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
      <button onClick={onClose}>편집 닫기</button>
    </div>
  );
}
