export type StatementPart = { id: string; text: string };

/** Choose which part of a statement too long for one import to work on next. */
export function StatementPartPicker({
  parts,
  selectedIndex,
  disabled,
  onSelect,
}: {
  parts: readonly StatementPart[];
  selectedIndex: number;
  disabled: boolean;
  onSelect: (index: number) => void;
}) {
  return (
    <div>
      <p role="status">
        파일이 길어서 {parts.length}개 묶음으로 나눴어요. 묶음을 하나씩 골라 확인하고 등록하세요.
      </p>
      <label>
        가져올 묶음
        <select
          value={selectedIndex}
          disabled={disabled}
          onChange={event => onSelect(Number(event.target.value))}
        >
          {parts.map((part, index) => (
            <option key={part.id} value={index}>
              {index + 1}/{parts.length} 묶음
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
