import type { TransactionInput } from '../../domain/contracts';
import type { DuplicateResolution, DuplicateReview } from '../../domain/duplicates';

export type DuplicateReviewState = {
  transactions: TransactionInput[];
  reviews: DuplicateReview[];
  resolutions: DuplicateResolution[];
};

function choiceValue(resolution: DuplicateResolution | undefined): string {
  if (resolution?.action === 'same') return `${resolution.target.type}:${resolution.target.id}`;
  return resolution?.action ?? '';
}

function resolutionFromChoice(clientId: string, choice: string): DuplicateResolution {
  if (choice === 'separate') return { clientId, action: 'separate' };

  return {
    clientId,
    action: 'same',
    target: {
      type: choice.startsWith('existing:') ? 'existing' : 'incoming',
      id: choice.split(':')[1],
    },
  };
}

function isUnresolved(state: DuplicateReviewState): boolean {
  return state.reviews.some(
    review => !state.resolutions.some(row => row.clientId === review.clientId),
  );
}

/** Asks whether each incoming row that matches an existing payment is the same payment. */
export function DuplicateReviewForm({
  state,
  busy,
  onChange,
  onSubmit,
  onBack,
}: {
  state: DuplicateReviewState;
  busy: boolean;
  onChange: (state: DuplicateReviewState) => void;
  onSubmit: () => Promise<void>;
  onBack: () => void;
}) {
  function choose(clientId: string, choice: string) {
    if (!choice) return;

    onChange({
      ...state,
      resolutions: [
        ...state.resolutions.filter(row => row.clientId !== clientId),
        resolutionFromChoice(clientId, choice),
      ],
    });
  }

  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        void onSubmit();
      }}
    >
      <h3>같은 결제인지 확인하세요</h3>
      <p className="muted">
        같은 날, 같은 금액의 내역입니다. 가맹점·시간·카드 정보가 다를 수 있어요. 실제로 별도
        결제했다면 각각 기록하세요.
      </p>
      {state.reviews.map(review => {
        const incoming = state.transactions.find(row => row.clientId === review.clientId);
        if (!incoming) return null;

        const resolution = state.resolutions.find(row => row.clientId === review.clientId);
        return (
          <div className="duplicate-choice" key={review.clientId}>
            <strong>
              {incoming.merchant} · {incoming.amount.toLocaleString('ko-KR')}원
            </strong>
            <p>
              {incoming.date} {incoming.time ?? ''} · {incoming.issuer}
            </p>
            <label>
              중복 처리
              <select
                required
                disabled={busy}
                value={choiceValue(resolution)}
                onChange={event => choose(review.clientId, event.target.value)}
              >
                <option value="">선택하세요</option>
                <option value="separate">별도 결제입니다 · 새로 기록</option>
                {review.candidates.map(candidate => (
                  <option
                    key={`${candidate.target.type}:${candidate.target.id}`}
                    value={`${candidate.target.type}:${candidate.target.id}`}
                  >
                    같은 거래: {candidate.transaction.merchant} ·{' '}
                    {candidate.transaction.time ?? '시간 미확인'} · {candidate.transaction.issuer} (
                    {candidate.target.type === 'existing' ? '기존 기록' : '이번에 가져오는 기록'})
                  </option>
                ))}
              </select>
            </label>
          </div>
        );
      })}
      <button className="primary" disabled={busy || isUnresolved(state)}>
        중복 확인 후 저장
      </button>
      <button type="button" className="text-button" disabled={busy} onClick={onBack}>
        입력으로 돌아가기
      </button>
    </form>
  );
}
