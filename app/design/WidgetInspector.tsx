import { useState, type Ref } from 'react';
import { Check, X } from 'lucide-react';
import {
  periodSchema,
  receiptRowMaximum,
  receiptTotalScopeSchema,
  widgetMeasureSchema,
  widgetWidthSchema,
  type GroupCategory,
  type Member,
  type Widget,
} from '../../domain/contracts';
import { seoulDate, withPeriod } from '../../domain/ledger';
import {
  measureLabels,
  receiptTotalScopeLabels,
  widgetDefinition,
  widgetDefinitionKinds,
} from '../../domain/widget-figures';
import { CategorySelect } from '../ledger/CategorySelect';
import { PeopleFields } from '../ledger/PeopleFields';
import { CustomRangeInputs } from './CustomRangeInputs';

type WidgetInspectorProps = {
  ref: Ref<HTMLElement>;
  widget: Widget;
  members: Member[];
  signedInAccountId: string;
  groupCategories: GroupCategory[];
  saveDisabled: boolean;
  onSave: () => void;
  onClose: () => void;
  onChange: (patch: Partial<Widget>) => void;
};

const decorativeKinds: ReadonlySet<Widget['kind']> = new Set(['note', 'sticker']);

function parsedRowLimit(text: string): number | null {
  const rowLimit = Number(text);
  return text.trim() && Number.isInteger(rowLimit) && rowLimit >= 1 && rowLimit <= receiptRowMaximum
    ? rowLimit
    : null;
}

/** Keeps what is being typed, so the field can be cleared mid-edit; only a whole 1–20 reaches the widget. */
function RowLimitField({
  rowLimit,
  onChange,
}: {
  rowLimit: number;
  onChange: (rowLimit: number) => void;
}) {
  const [typed, setTyped] = useState(String(rowLimit));

  return (
    <label>
      보여줄 줄 수
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={receiptRowMaximum}
        value={typed}
        onChange={event => {
          setTyped(event.target.value);
          const parsed = parsedRowLimit(event.target.value);
          if (parsed !== null) onChange(parsed);
        }}
        onBlur={() => setTyped(String(rowLimit))}
      />
    </label>
  );
}

/** The sheet that edits the selected widget's look and the spending it shows. */
export function WidgetInspector({
  ref,
  widget,
  members,
  signedInAccountId,
  groupCategories,
  saveDisabled,
  onSave,
  onClose,
  onChange,
}: WidgetInspectorProps) {
  const { query } = widget;
  const definition = widgetDefinition(widget);
  const hasSpending = !decorativeKinds.has(widget.kind);

  return (
    <aside ref={ref} className="inspector" aria-label="위젯 편집">
      <div className="panel-heading">
        <h2>내 취향으로</h2>
        <button
          className="secondary"
          aria-label="꾸민 다이어리 저장"
          disabled={saveDisabled}
          onClick={onSave}
        >
          <Check size={16} />
          저장
        </button>
        <button aria-label="요소 편집 닫기" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <fieldset className="inspector-group">
        <legend>모양</legend>
        <label>
          제목
          <input
            value={widget.title}
            maxLength={60}
            onChange={event => onChange({ title: event.target.value })}
          />
        </label>
        <label>
          색감
          <input
            type="color"
            value={widget.color}
            onChange={event => onChange({ color: event.target.value })}
          />
        </label>
        <label>
          크기
          <select
            value={widget.width}
            onChange={event => {
              const width = widgetWidthSchema.safeParse(event.target.value);
              if (width.success) onChange({ width: width.data });
            }}
          >
            <option value="half">반 칸</option>
            <option value="full">한 칸 가득</option>
          </select>
        </label>
        <label>
          <span className="field-heading">
            기울기 <output aria-hidden="true">{widget.rotation}°</output>
          </span>
          <input
            type="range"
            min={-8}
            max={8}
            value={widget.rotation}
            aria-valuetext={`${widget.rotation}도`}
            onChange={event => onChange({ rotation: Number(event.target.value) })}
          />
        </label>
        {decorativeKinds.has(widget.kind) && (
          <label>
            내용
            <textarea
              value={widget.content}
              maxLength={500}
              onChange={event => onChange({ content: event.target.value })}
            />
          </label>
        )}
      </fieldset>
      {hasSpending && (
        <fieldset className="inspector-group">
          <legend>보여줄 소비</legend>
          <label>
            소비 기간
            <select
              value={query.period}
              onChange={event =>
                onChange({
                  query: withPeriod(
                    query,
                    periodSchema.parse(event.target.value),
                    seoulDate(new Date()),
                  ),
                })
              }
            >
              <option value="this-month">이번 달</option>
              <option value="last-month">지난달</option>
              <option value="this-week">이번 주</option>
              <option value="all">전체</option>
              <option value="custom">직접 지정</option>
            </select>
          </label>
          {query.period === 'custom' && (
            <CustomRangeInputs query={query} onChange={custom => onChange({ query: custom })} />
          )}
          <label>
            가맹점에 포함된 말
            <input
              maxLength={120}
              value={query.merchant ?? ''}
              onChange={event =>
                onChange({ query: { ...query, merchant: event.target.value || null } })
              }
            />
          </label>
          <label>
            기록한 사람
            <select
              value={query.ownerId ?? ''}
              onChange={event =>
                onChange({ query: { ...query, ownerId: event.target.value || null } })
              }
            >
              <option value="">모두</option>
              {members.map(member => (
                <option key={member.id} value={member.id}>
                  {member.id === signedInAccountId ? '나' : member.name}
                </option>
              ))}
            </select>
          </label>
          <PeopleFields
            members={members}
            emptyLabel="전체"
            prefix="조회할 "
            value={query}
            onChange={people => onChange({ query: { ...query, ...people } })}
          />
          <label>
            카테고리
            <CategorySelect
              label="카테고리"
              groups={groupCategories}
              category={query.category}
              groupCategoryId={query.groupCategoryId}
              allowAll
              onChange={(category, groupCategoryId) =>
                onChange({ query: { ...query, category, groupCategoryId } })
              }
            />
          </label>
          {widgetDefinitionKinds.measure.has(widget.kind) && (
            <label>
              보여줄 값
              <select
                value={definition.measure}
                onChange={event => {
                  const measure = widgetMeasureSchema.safeParse(event.target.value);
                  if (measure.success) onChange({ measure: measure.data });
                }}
              >
                {widgetMeasureSchema.options.map(measure => (
                  <option key={measure} value={measure}>
                    {measureLabels[measure]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {widgetDefinitionKinds.rowLimit.has(widget.kind) && (
            <>
              <RowLimitField
                key={widget.id}
                rowLimit={definition.rowLimit}
                onChange={rowLimit => onChange({ rowLimit })}
              />
              <label>
                아래 합계
                <select
                  value={definition.totalScope}
                  onChange={event => {
                    const totalScope = receiptTotalScopeSchema.safeParse(event.target.value);
                    if (totalScope.success) onChange({ totalScope: totalScope.data });
                  }}
                >
                  {receiptTotalScopeSchema.options.map(scope => (
                    <option key={scope} value={scope}>
                      {receiptTotalScopeLabels[scope]}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {widget.kind === 'gauge' && (
            <label>
              예산
              <input
                type="number"
                min={1}
                max={1000000000}
                value={widget.budget ?? 1000000}
                onChange={event => onChange({ budget: Number(event.target.value) })}
              />
            </label>
          )}
        </fieldset>
      )}
    </aside>
  );
}
