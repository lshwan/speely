import { useEffect, useState } from 'react';
import { api } from '../api';
import { deletionAttempts, type DeletionAttempt } from './deletion-attempts';
import { erasureMarker } from './AccountErasureGate';

export function DeletionRecoveryNotice() {
  const [attempts, setAttempts] = useState<DeletionAttempt[]>(() => deletionAttempts());

  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');

  useEffect(() => {
    const update = () => setAttempts(deletionAttempts());
    window.addEventListener('storage', update);
    window.addEventListener('speely-erasure-finished', update);

    return () => {
      window.removeEventListener('storage', update);
      window.removeEventListener('speely-erasure-finished', update);
    };
  }, []);

  async function recover() {
    setBusy(true);
    setMessage('');

    try {
      for (const attempt of attempts) {
        const result = await api<{ completed: boolean }>('/account/deletion-result', 'POST', {
          receiptToken: attempt.receiptToken,
        });
        if (!result.completed) continue;
        // Durable handoff before emitting the event: a reload resumes local erasure.
        localStorage.setItem(erasureMarker, attempt.ownerId);
        window.dispatchEvent(
          new CustomEvent('speely-account-erasure', { detail: attempt.ownerId }),
        );

        setAttempts([]);
        return;
      }

      setMessage(
        '삭제 완료를 아직 확인하지 못했어요. 기기 자료는 유지합니다. 삭제 요청을 다시 하려면 해당 계정으로 로그인한 뒤 설정에서 진행하세요.',
      );
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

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
