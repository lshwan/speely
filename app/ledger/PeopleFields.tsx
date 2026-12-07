import type { TransactionInput } from '../../domain/contracts';

export type People = Pick<TransactionInput, 'payerId' | 'consumerId'>;

type PeopleFieldsProps = {
  members: readonly { id: string; name: string }[];
  value: People;
  onChange: (value: People) => void;
  prefix?: string;
  emptyLabel?: string;
  disabled?: boolean;
};

const personFields = [
  { field: 'payerId', label: '카드 소유자' },
  { field: 'consumerId', label: '실제 소비자' },
] as const;

export function PeopleFields({
  members,
  value,
  onChange,
  prefix = '',
  emptyLabel = '미확인',
  disabled = false,
}: PeopleFieldsProps) {
  return (
    <>
      {personFields.map(({ field, label }) => (
        <label key={field}>
          {label}
          <select
            disabled={disabled}
            name={field}
            aria-label={`${prefix}${label}`}
            value={value[field] ?? ''}
            onChange={event => onChange({ [field]: event.target.value || null })}
          >
            <option value="">{emptyLabel}</option>
            {members.map(member => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
      ))}
    </>
  );
}
