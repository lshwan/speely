import { useEffect, useRef } from 'react';
import { TriangleAlert } from 'lucide-react';

/** Asks before the sheet closes over read rows that live only in memory until kept. */
export function UnkeptReviewPrompt({
  busy,
  canKeep,
  onKeepAndClose,
  onClose,
  onStay,
}: {
  busy: boolean;
  canKeep: boolean;
  onKeepAndClose: () => void;
  onClose: () => void;
  onStay: () => void;
}) {
  const promptRef = useRef<HTMLElement>(null);
  useEffect(() => {
    promptRef.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  return (
    <section ref={promptRef} className="unkept-review" aria-labelledby="unkept-review-title">
      <p id="unkept-review-title" role="alert">
        <TriangleAlert size={16} aria-hidden="true" />
        보관하지 않은 확인 내역은 앱을 닫으면 사라져요.
      </p>
      <div className="unkept-review-actions">
        <button className="primary" disabled={busy || !canKeep} onClick={onKeepAndClose}>
          보관하고 닫기
        </button>
        <button className="secondary" disabled={busy} onClick={onClose}>
          보관하지 않고 닫기
        </button>
        <button className="secondary" disabled={busy} onClick={onStay}>
          계속 확인
        </button>
      </div>
    </section>
  );
}
