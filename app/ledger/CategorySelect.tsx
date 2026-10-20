import { categorySchema, type GroupCategory, type TransactionInput } from '../../domain/contracts';

type Category = TransactionInput['category'];

export function categoryLabel(
  value: { category: Category; groupCategoryId?: string | null },
  groups: GroupCategory[],
) {
  return groups.find(group => group.id === value.groupCategoryId)?.name ?? value.category;
}

export function CategorySelect({
  label,
  category,
  groupCategoryId,
  groups,
  onChange,
  allowAll = false,
  disabled = false,
}: {
  label: string;
  category: Category | null;
  groupCategoryId?: string | null;
  groups: GroupCategory[];
  onChange: (category: Category | null, id: string | null) => void;
  allowAll?: boolean;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label={label}
      disabled={disabled}
      value={groupCategoryId ? `group:${groupCategoryId}` : (category ?? '')}
      onChange={event => {
        const value = event.target.value;

        if (value.startsWith('group:')) {
          const group = groups.find(row => row.id === value.slice(6));
          if (group) onChange(group.baseCategory, group.id);
        } else onChange(value ? categorySchema.parse(value) : null, null);
      }}
    >
      {allowAll && <option value="">전체</option>}
      {categorySchema.options.map(value => (
        <option key={value} value={value}>
          {value}
        </option>
      ))}
      {groups.some(row => allowAll || !row.archived || row.id === groupCategoryId) && (
        <optgroup label="함께 쓰는 카테고리">
          {groups
            .filter(row => allowAll || !row.archived || row.id === groupCategoryId)
            .map(row => (
              <option key={row.id} value={`group:${row.id}`} disabled={row.archived && !allowAll}>
                {row.name}
                {row.archived ? ' (보관됨)' : ''}
              </option>
            ))}
        </optgroup>
      )}
    </select>
  );
}
