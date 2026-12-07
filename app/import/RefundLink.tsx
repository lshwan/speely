import type { Transaction } from '../../domain/contracts';
import { remainingAmountWon } from '../../domain/refund-link';

/** Links a refund to one of the user's own purchases that still has an amount left to refund. */
export function RefundLink({
  rows,
  value,
  onChange,
  disabled,
}: {
  rows: Transaction[];
  value: string | null;
  onChange: (id: string | null) => void;
  disabled: boolean;
}) {
  return (
    <div className="refund-link">
      <label>
        원 결제 연결
        <select
          value={value ?? ''}
          disabled={disabled}
          onChange={event => onChange(event.target.value || null)}
        >
          <option value="">연결하지 않음 · 원 결제 미확인</option>
          {rows
            .filter(row => row.kind === 'purchase')
            .map(row => {
              const remaining = remainingAmountWon(row, rows);
              return (
                <option key={row.id} value={row.id} disabled={remaining <= 0}>
                  {row.date} · {row.merchant} · {row.issuer} · 남은{' '}
                  {remaining.toLocaleString('ko-KR')}원
                </option>
              );
            })}
        </select>
      </label>
      <p className="muted hint">
        본인 결제만 · 원 결제의 분류를 따라요 · 남은 금액을 넘는 환불은 저장되지 않아요
      </p>
    </div>
  );
}
