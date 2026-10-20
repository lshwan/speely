import type { ManualDraft } from '../offline/manual-drafts';

/** Recovery for an unreadable manual draft, the offer to continue a kept one, and their notice. */
export function ManualDraftControls({
  failed,
  discardPromptOpen,
  savedDraft,
  notice,
  busy,
  onRetry,
  onDiscardPromptChange,
  onConfirmDiscard,
  onRestore,
  onDelete,
}: {
  failed: boolean;
  discardPromptOpen: boolean;
  savedDraft: ManualDraft | null;
  notice: string;
  busy: boolean;
  onRetry: () => void;
  onDiscardPromptChange: (open: boolean) => void;
  onConfirmDiscard: () => void;
  onRestore: () => void;
  onDelete: () => void;
}) {
  return (
    <>
      {failed && (
        <div>
          <p role="alert" className="error">
            기기의 초안을 열지 못했어요. 새 기록을 입력할 수 있지만 초안 보관은 다시 확인한 뒤
            사용할 수 있어요.
          </p>
          <button type="button" disabled={busy} onClick={onRetry}>
            초안 다시 확인
          </button>
          {discardPromptOpen ? (
            <div>
              <p>
                이 계정의 현재 가계부에 보관된 읽을 수 없는 초안을 삭제합니다. 삭제하면 복구할 수
                없어요. 지금 입력 중인 내용과 저장된 거래는 유지됩니다.
              </p>
              <button type="button" disabled={busy} onClick={onConfirmDiscard}>
                읽을 수 없는 초안 삭제 확인
              </button>
              <button type="button" disabled={busy} onClick={() => onDiscardPromptChange(false)}>
                삭제 취소
              </button>
            </div>
          ) : (
            <button type="button" disabled={busy} onClick={() => onDiscardPromptChange(true)}>
              읽을 수 없는 초안 삭제
            </button>
          )}
        </div>
      )}
      {savedDraft && (
        <section aria-label="보관한 수동 초안">
          <h3>작성 중인 기록이 있어요</h3>
          <p>
            {savedDraft.merchant || '가맹점 미입력'} · {savedDraft.amount || '금액 미입력'}
          </p>
          <button type="button" disabled={busy} onClick={onRestore}>
            보관한 초안 이어 쓰기
          </button>
          <button type="button" disabled={busy} onClick={onDelete}>
            보관한 초안 삭제
          </button>
        </section>
      )}
      {notice && <p role="status">{notice}</p>}
    </>
  );
}
