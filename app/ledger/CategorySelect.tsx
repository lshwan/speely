import type { ChangeEvent } from 'react';
import { categorySchema, type GroupCategory, type TransactionInput } from '../../domain/contracts';

type Category = TransactionInput['category'];

type CategorySelectProps = {
  label: string;
  category: Category | null;
  groupCategoryId?: string | null;
  groups: GroupCategory[];
  onChange: (category: Category | null, groupCategoryId: string | null) => void;
  allowAll?: boolean;
  disabled?: boolean;
};

const groupOptionPrefix = 'group:';

export function categoryLabel(
  transaction: { category: Category; groupCategoryId?: string | null },
  groupCategories: readonly GroupCategory[],
): string {
  const groupCategory = groupCategories.find(
    candidate => candidate.id === transaction.groupCategoryId,
  );
  return groupCategory?.name ?? transaction.category;
}

export function CategorySelect({
  label,
  category,
  groupCategoryId,
  groups,
  onChange,
  allowAll = false,
  disabled = false,
}: CategorySelectProps) {
  const visibleGroups = groups.filter(
    groupCategory => allowAll || !groupCategory.archived || groupCategory.id === groupCategoryId,
  );
  const selectedValue = groupCategoryId
    ? `${groupOptionPrefix}${groupCategoryId}`
    : (category ?? '');

  function handleChange(event: ChangeEvent<HTMLSelectElement>) {
    const selected = event.target.value;
    if (!selected.startsWith(groupOptionPrefix)) {
      onChange(selected ? categorySchema.parse(selected) : null, null);
      return;
    }

    const selectedGroupId = selected.slice(groupOptionPrefix.length);
    const groupCategory = groups.find(candidate => candidate.id === selectedGroupId);
    if (groupCategory) onChange(groupCategory.baseCategory, groupCategory.id);
  }

  return (
    <select aria-label={label} disabled={disabled} value={selectedValue} onChange={handleChange}>
      {allowAll && <option value="">전체</option>}
      {categorySchema.options.map(baseCategory => (
        <option key={baseCategory} value={baseCategory}>
          {baseCategory}
        </option>
      ))}
      {visibleGroups.length > 0 && (
        <optgroup label="함께 쓰는 카테고리">
          {visibleGroups.map(groupCategory => (
            <option
              key={groupCategory.id}
              value={`${groupOptionPrefix}${groupCategory.id}`}
              disabled={groupCategory.archived && !allowAll}
            >
              {groupCategory.name}
              {groupCategory.archived ? ' (보관됨)' : ''}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
