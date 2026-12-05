import type { CustomQuery } from '../../domain/contracts';

export function CustomRangeInputs({
  query,
  onChange,
}: {
  query: CustomQuery;
  onChange: (query: CustomQuery) => void;
}) {
  return (
    <>
      <label>
        시작일
        <input
          type="date"
          value={query.from}
          max={query.to}
          onChange={event => {
            if (event.target.value && event.target.value <= query.to)
              onChange({ ...query, from: event.target.value });
          }}
        />
      </label>
      <label>
        종료일
        <input
          type="date"
          value={query.to}
          min={query.from}
          onChange={event => {
            if (event.target.value && event.target.value >= query.from)
              onChange({ ...query, to: event.target.value });
          }}
        />
      </label>
    </>
  );
}
