import { sameDesignContent } from '../../domain/design-equality';
import { useEffect, useRef, useState } from 'react';
import type { Dashboard } from '../../domain/contracts';
import {
  loadDesignDraft,
  saveDesignDraft,
  discardUnreadableDesignDraft,
  type DesignDraft,
} from '../offline/design-drafts';
import type { EncryptedDraftState } from '../offline/encrypted-drafts';

export function DesignDraftPanel({
  ownerId,
  groupId,
  busy,
  editing,
  current,
  committed,
  onRestore,
}: {
  ownerId: string;
  groupId: string;
  busy: boolean;
  editing: boolean;
  current: { id: string | null; revision: number; document: Dashboard };
  committed: DesignDraft | null;
  onRestore: (draft: DesignDraft) => void;
}) {
  const [state, setState] = useState<EncryptedDraftState<DesignDraft> | null>(null),
    [working, setWorking] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [confirmRestore, setConfirmRestore] = useState(false);

  const [readFailed, setReadFailed] = useState(false),
    [confirmDiscard, setConfirmDiscard] = useState(false);

  const attemptedCleanup = useRef('');

  useEffect(() => {
    let active = true;

    void loadDesignDraft(ownerId, groupId)
      .then(value => {
        if (active) {
          setState(value);
          setReadFailed(false);
        }
      })
      .catch(() => {
        if (active) {
          setReadFailed(true);
          setError('기기의 디자인 초안을 읽지 못했어요. 현재 편집과 서버 저장은 계속할 수 있어요.');
        }
      });

    return () => {
      active = false;
    };
  }, [ownerId, groupId]);

  useEffect(() => {
    const draft = state?.payload;

    if (
      !draft ||
      !committed ||
      working ||
      busy ||
      draft.id !== committed.id ||
      committed.revision <= draft.revision ||
      !sameDesignContent(draft.document, committed.document)
    )
      return;

    const key = `${state.revision}:${committed.id}:${committed.revision}`;
    if (attemptedCleanup.current === key) return;
    attemptedCleanup.current = key;

    setWorking(true);

    void saveDesignDraft(ownerId, groupId, state.revision, null)
      .then(value => {
        setState(value);
        setNotice('서버에 저장된 디자인의 기기 초안을 정리했어요.');
      })
      .catch(() => {
        setError('서버 저장은 확인했지만 기기 초안 정리에 실패했어요. 초안을 다시 확인하세요.');
      })
      .finally(() => {
        setWorking(false);
      });
  }, [state, committed, busy, ownerId, groupId]);

  async function reload() {
    setWorking(true);
    setError('');
    setConfirmRestore(false);
    setConfirmDiscard(false);

    try {
      setState(await loadDesignDraft(ownerId, groupId));
      setReadFailed(false);
    } catch {
      setReadFailed(true);
      setError('디자인 초안을 읽지 못했어요. 현재 편집은 유지됩니다.');
    } finally {
      setWorking(false);
    }
  }

  async function repair() {
    if (busy || working) return;
    setWorking(true);
    setError('');

    try {
      setState(await discardUnreadableDesignDraft(ownerId, groupId));
      setReadFailed(false);
      setConfirmDiscard(false);
      setNotice('읽을 수 없는 디자인 초안을 삭제했어요. 현재 편집은 유지됩니다.');
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setWorking(false);
    }
  }

  async function keep(remove = false) {
    if (!state) return;
    setWorking(true);
    setError('');
    setNotice('');
    setConfirmRestore(false);

    try {
      setState(
        await saveDesignDraft(
          ownerId,
          groupId,
          state.revision,
          remove
            ? null
            : {
                id: current.id ?? state.payload?.id ?? crypto.randomUUID(),
                revision: current.revision,
                document: current.document,
              },
        ),
      );

      setNotice(
        remove ? '기기의 디자인 초안을 삭제했어요.' : '디자인을 이 기기에 암호화해 보관했어요.',
      );
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setWorking(false);
    }
  }

  if (!editing && !state?.payload && !error && !notice) return null;

  return (
    <section className="panel" aria-label="디자인 초안 보관">
      <h2>꾸미던 다이어리 이어 쓰기</h2>
      <p>
        현재 디자인을 이 기기에 7일 동안 보관합니다. 같은 계정·가계부에서 복원할 수 있으며 서버
        저장은 별도로 해야 해요.
      </p>
      {error && (
        <>
          <p role="alert">{error}</p>
          <button disabled={busy || working} onClick={() => void reload()}>
            디자인 초안 다시 확인
          </button>
        </>
      )}
      {readFailed &&
        (confirmDiscard ? (
          <div>
            <p>
              이 계정·가계부의 읽을 수 없는 디자인 초안을 삭제합니다. 복구할 수 없으며 현재 편집과
              서버에 저장된 디자인은 유지됩니다.
            </p>
            <button disabled={busy || working} onClick={() => void repair()}>
              손상된 디자인 초안 삭제 확인
            </button>
            <button disabled={busy || working} onClick={() => setConfirmDiscard(false)}>
              디자인 초안 삭제 취소
            </button>
          </div>
        ) : (
          <button disabled={busy || working} onClick={() => setConfirmDiscard(true)}>
            읽을 수 없는 디자인 초안 삭제
          </button>
        ))}
      {notice && <p role="status">{notice}</p>}
      {editing && (
        <button disabled={busy || working || !state} onClick={() => void keep()}>
          디자인 기기에 보관
        </button>
      )}
      {state?.payload && (
        <>
          <p>보관한 디자인: {state.payload.document.title}</p>
          {confirmRestore ? (
            <>
              <p>
                현재 편집을 보관된 디자인으로 바꿉니다. 서버의 디자인은 저장 버튼을 누르기 전까지
                유지됩니다.
              </p>
              <button
                disabled={busy || working}
                onClick={() => {
                  onRestore(state.payload!);
                  setConfirmRestore(false);
                  setNotice('디자인 초안을 불러왔어요. 확인하고 서버에 저장하세요.');
                }}
              >
                보관한 디자인으로 바꾸기
              </button>
              <button disabled={busy || working} onClick={() => setConfirmRestore(false)}>
                복원 취소
              </button>
            </>
          ) : (
            <button disabled={busy || working} onClick={() => setConfirmRestore(true)}>
              디자인 초안 이어 쓰기
            </button>
          )}
          <button disabled={busy || working} onClick={() => void keep(true)}>
            디자인 초안 삭제
          </button>
        </>
      )}
    </section>
  );
}
