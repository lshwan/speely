import { useEffect, useState } from 'react';
import { loadDesignSaves, type DesignSaveState } from '../offline/design-save-queue';
import type { DesignDraft } from '../offline/design-drafts';

export function DesignSaveRecovery({
  ownerId,
  groupId,
  busy,
  version,
  onRecover,
}: {
  ownerId: string;
  groupId: string;
  busy: boolean;
  version: number;
  onRecover: (request: DesignDraft) => void;
}) {
  const [state, setState] = useState<DesignSaveState[]>([]),
    [error, setError] = useState(''),
    [confirm, setConfirm] = useState<string | null>(null),
    [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setConfirm(null);

    void loadDesignSaves(ownerId, groupId)
      .then(value => {
        if (active) {
          setState(value);
          setError('');
        }
      })
      .catch(() => {
        if (active)
          setError(
            '기기의 디자인 저장 요청을 읽지 못했어요. 현재 편집을 유지하고 다시 확인해 주세요.',
          );
      });

    return () => {
      active = false;
    };
  }, [ownerId, groupId, version, retry]);

  if (!state.length && !error) return null;

  return (
    <section className="panel" aria-label="디자인 저장 요청 복구">
      <h2>아직 확인하지 못한 디자인 저장</h2>
      <p>
        저장 버튼을 눌렀던 디자인을 이 기기에 암호화해 보관하고 있어요. 서버 저장 결과를 확인할
        때까지 유지합니다.
      </p>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} onClick={() => setRetry(x => x + 1)}>
        저장 요청 다시 확인
      </button>
      {state.map(record => (
        <div key={record.id}>
          <p>저장할 디자인: {record.payload.document.title}</p>
          {confirm === record.id ? (
            <>
              <p>
                현재 화면의 편집을 보관한 요청으로 바꾸고 서버 저장을 확인합니다. 다른 기기의 변경과
                충돌하면 사용할 디자인을 선택할 수 있어요.
              </p>
              <button
                disabled={busy}
                onClick={() => {
                  setConfirm(null);
                  onRecover(record.payload);
                }}
              >
                보관한 저장 요청 확인
              </button>
              <button disabled={busy} onClick={() => setConfirm(null)}>
                이어 확인 취소
              </button>
            </>
          ) : (
            <button disabled={busy} onClick={() => setConfirm(record.id)}>
              저장 요청 이어서 확인
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
