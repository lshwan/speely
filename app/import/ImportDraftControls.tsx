/** Keeping the source and its review on the device, and recovering or deleting what was kept. */
import { CircleCheck } from 'lucide-react';
import { Disclosure } from '../design/Disclosure';

export function ImportDraftControls({
  failed,
  discardPromptOpen,
  hasSavedDraft,
  reviewKept,
  notice,
  busy,
  fileReading,
  canKeep,
  onReload,
  onDiscardPromptChange,
  onConfirmDiscard,
  onRestore,
  onDelete,
  onKeep,
}: {
  failed: boolean;
  discardPromptOpen: boolean;
  hasSavedDraft: boolean;
  reviewKept: boolean;
  notice: string;
  busy: boolean;
  fileReading: boolean;
  canKeep: boolean;
  onReload: () => void;
  onDiscardPromptChange: (open: boolean) => void;
  onConfirmDiscard: () => void;
  onRestore: () => void;
  onDelete: () => void;
  onKeep: () => void;
}) {
  return (
    <section aria-label="가져오기 초안 보관">
      {failed && (
        <>
          <p role="alert">기기의 가져오기 초안을 읽지 못했어요. 현재 입력은 계속할 수 있어요.</p>
          <button disabled={busy} onClick={onReload}>
            가져오기 초안 다시 확인
          </button>
          {discardPromptOpen ? (
            <div>
              <p>
                이 계정·가계부의 읽을 수 없는 원문과 확인 내역을 삭제합니다. 복구할 수 없으며 현재
                입력과 등록된 거래는 유지됩니다.
              </p>
              <button disabled={busy} onClick={onConfirmDiscard}>
                손상된 가져오기 초안 삭제 확인
              </button>
              <button disabled={busy} onClick={() => onDiscardPromptChange(false)}>
                가져오기 초안 삭제 취소
              </button>
            </div>
          ) : (
            <button disabled={busy} onClick={() => onDiscardPromptChange(true)}>
              읽을 수 없는 가져오기 초안 삭제
            </button>
          )}
        </>
      )}
      {hasSavedDraft && (
        <>
          <p>이 가계부에서 보관한 가져오기 초안이 있어요.</p>
          <button disabled={busy || fileReading} onClick={onRestore}>
            가져오기 초안 이어 쓰기
          </button>
          <button disabled={busy} onClick={onDelete}>
            가져오기 초안 삭제
          </button>
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      <div className="keep-review">
        <button className="secondary" disabled={busy || fileReading || !canKeep} onClick={onKeep}>
          원문과 확인 내역 보관
        </button>
        {reviewKept && (
          <span className="kept-badge">
            <CircleCheck size={16} aria-hidden="true" />
            보관됨
          </span>
        )}
        <Disclosure line="이 기기에 7일간 암호화 보관해요">
          <p>
            선택하면 원문과 수정 내역을 이 기기에 암호화해 7일간 보관합니다. 서버로 보내지 않으며,
            만료 후 다음 확인 때 삭제됩니다.
          </p>
        </Disclosure>
      </div>
    </section>
  );
}
