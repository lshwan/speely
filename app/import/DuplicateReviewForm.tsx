import { useId } from 'react';
import { CircleDot, CopyPlus, Link2 } from 'lucide-react';
import type { TransactionInput } from '../../domain/contracts';
import type { DuplicateResolution, DuplicateReview } from '../../domain/duplicates';
import { StepActions } from './ImportSteps';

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

type Candidate = DuplicateReview['candidates'][number];

type ComparedRecord = Pick<TransactionInput, 'merchant' | 'time' | 'issuer'>;

const comparedFields: readonly { field: keyof ComparedRecord; label: string }[] = [
  { field: 'merchant', label: '가맹점' },
  { field: 'time', label: '시간' },
  { field: 'issuer', label: '카드사' },
];

function targetLabel(candidate: Candidate): string {
  return candidate.target.type === 'existing' ? '기존 기록' : '이번에 가져오는 기록';
}

function shownValue(record: ComparedRecord, field: keyof ComparedRecord): string {
  return record[field] ?? '없음';
}

/** The incoming row beside each candidate, with the fields that differ marked. */
function DuplicateComparison({
  incoming,
  candidates,
}: {
  incoming: TransactionInput;
  candidates: readonly Candidate[];
}) {
  return (
    <table className="duplicate-compare">
      <thead>
        <tr>
          <td />
          <th scope="col">새 기록</th>
          {candidates.map(candidate => (
            <th key={`${candidate.target.type}:${candidate.target.id}`} scope="col">
              {targetLabel(candidate)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {comparedFields.map(({ field, label }) => (
          <tr key={field}>
            <th scope="row">{label}</th>
            <td>{shownValue(incoming, field)}</td>
            {candidates.map(candidate => {
              const differs = candidate.transaction[field] !== incoming[field];
              return (
                <td
                  key={`${candidate.target.type}:${candidate.target.id}`}
                  className={differs ? 'differs' : undefined}
                >
                  {shownValue(candidate.transaction, field)}
                  {differs && <CircleDot size={12} role="img" aria-label="다름" />}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One incoming row that may repeat a payment: the records side by side, then the choice as cards. */
function DuplicateChoice({
  review,
  incoming,
  resolution,
  busy,
  onChoose,
}: {
  review: DuplicateReview;
  incoming: TransactionInput;
  resolution: DuplicateResolution | undefined;
  busy: boolean;
  onChoose: (choice: string) => void;
}) {
  const chosen = choiceValue(resolution);
  const groupName = useId();

  return (
    <section className="duplicate-choice" aria-label={`${incoming.merchant} 중복 확인`}>
      <p className="duplicate-same">
        <span>{incoming.date}</span>
        <strong className="money">{incoming.amount.toLocaleString('ko-KR')}원</strong>
      </p>
      <DuplicateComparison incoming={incoming} candidates={review.candidates} />
      <div className="choice-cards" role="radiogroup" aria-label="중복 처리">
        {review.candidates.map(candidate => {
          const value = `${candidate.target.type}:${candidate.target.id}`;
          return (
            <label key={value} className="choice-card">
              <input
                type="radio"
                name={groupName}
                value={value}
                required
                disabled={busy}
                checked={chosen === value}
                aria-label={`같은 결제 · ${candidate.transaction.merchant} (${targetLabel(candidate)})`}
                onChange={() => onChoose(value)}
              />
              <Link2 size={18} aria-hidden="true" />
              <strong>같은 결제</strong>
              <small>{targetLabel(candidate)}만 남겨요</small>
            </label>
          );
        })}
        <label className="choice-card">
          <input
            type="radio"
            name={groupName}
            value="separate"
            required
            disabled={busy}
            checked={chosen === 'separate'}
            aria-label="별도 결제 · 새로 기록"
            onChange={() => onChoose('separate')}
          />
          <CopyPlus size={18} aria-hidden="true" />
          <strong>별도 결제</strong>
          <small>새로 기록해요</small>
        </label>
      </div>
    </section>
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
      className="duplicate-review import-step"
      onSubmit={event => {
        event.preventDefault();
        void onSubmit();
      }}
    >
      <h3>같은 결제인지 확인하세요</h3>
      <div className="step-scroll duplicate-list">
        {state.reviews.map(review => {
          const incoming = state.transactions.find(row => row.clientId === review.clientId);
          if (!incoming) return null;

          return (
            <DuplicateChoice
              key={review.clientId}
              review={review}
              incoming={incoming}
              resolution={state.resolutions.find(row => row.clientId === review.clientId)}
              busy={busy}
              onChoose={choice => choose(review.clientId, choice)}
            />
          );
        })}
      </div>
      <StepActions>
        <button type="button" className="secondary" disabled={busy} onClick={onBack}>
          입력으로 돌아가기
        </button>
        <button className="primary" disabled={busy || isUnresolved(state)}>
          중복 확인 후 저장
        </button>
      </StepActions>
    </form>
  );
}
