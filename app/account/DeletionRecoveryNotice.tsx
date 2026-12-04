import { useDeletionRecovery } from './useDeletionRecovery';

export function DeletionRecoveryNotice() {
  const { attempts, busy, message, recover } = useDeletionRecovery();

  if (!attempts.length) return null;

  return (
    <section
      className="panel settings-panel deletion-recovery-notice"
      aria-label="이전 탈퇴 요청 확인"
    >
      <h2>이전 탈퇴 요청이 있어요</h2>
      <p>
        삭제 결과를 확인한 뒤 해당 계정의 기기 자료를 정리할 수 있어요. 다른 계정의 기록은
        유지됩니다.
      </p>
      {message && <p role="status">{message}</p>}
      <button className="secondary" disabled={busy} onClick={() => void recover()}>
        {busy ? '확인 중…' : '이전 탈퇴 결과 확인'}
      </button>
    </section>
  );
}
