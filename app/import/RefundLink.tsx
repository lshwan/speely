import type { Transaction } from '../../domain/contracts';

function remainingAmountWon(purchase: Transaction, rows: readonly Transaction[]): number {
  const refundedWon = rows
    .filter(refund => refund.kind === 'refund' && refund.refundOf === purchase.id)
    .reduce((sum, refund) => sum + refund.amount, 0);
  return purchase.amount - refundedWon;
}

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
      <p className="muted">
        본인 결제만 연결할 수 있어요. 연결하면 원 결제의 분류를 먼저 적용하며, 남은 결제액을
        초과하는 환불은 저장되지 않습니다.
      </p>
    </div>
  );
}
