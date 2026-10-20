import type { TransactionInput } from '../../domain/contracts';

export type People = Pick<TransactionInput, 'payerId' | 'consumerId'>;

export function PeopleFields({
  members,
  value,
  onChange,
  prefix = '',
  emptyLabel = '미확인',
  disabled = false,
}: {
  members: { id: string; name: string }[];
  value: People;
  onChange: (value: People) => void;
  prefix?: string;
  emptyLabel?: string;
  disabled?: boolean;
}) {
  return (
    <>
      {(
        [
          ['payerId', '카드 소유자'],
          ['consumerId', '실제 소비자'],
        ] as const
      ).map(([field, label]) => (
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
