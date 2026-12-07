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
import { Disclosure } from './Disclosure';
import { useAsyncAction } from '../useAsyncAction';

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
  const draftAction = useAsyncAction();
  const { run, fail } = draftAction;
  const working = draftAction.running,
    error = draftAction.failure;

  const [state, setState] = useState<EncryptedDraftState<DesignDraft> | null>(null),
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
          fail('기기의 디자인 초안을 읽지 못했어요. 현재 편집과 서버 저장은 계속할 수 있어요.');
        }
      });

    return () => {
      active = false;
    };
  }, [ownerId, groupId, fail]);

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

    void run(async () => {
      try {
        setState(await saveDesignDraft(ownerId, groupId, state.revision, null));
        setNotice('서버에 저장된 디자인의 기기 초안을 정리했어요.');
      } catch {
        fail('서버 저장은 확인했지만 기기 초안 정리에 실패했어요. 초안을 다시 확인하세요.');
      }
    });
  }, [state, committed, busy, ownerId, groupId, run, fail]);

  function reload() {
    return run(async () => {
      setConfirmRestore(false);
      setConfirmDiscard(false);

      try {
        setState(await loadDesignDraft(ownerId, groupId));
        setReadFailed(false);
      } catch {
        setReadFailed(true);
        fail('디자인 초안을 읽지 못했어요. 현재 편집은 유지됩니다.');
      }
    });
  }

  async function repair() {
    if (busy || working) return;

    await run(async () => {
      setState(await discardUnreadableDesignDraft(ownerId, groupId));
      setReadFailed(false);
      setConfirmDiscard(false);
      setNotice('읽을 수 없는 디자인 초안을 삭제했어요. 현재 편집은 유지됩니다.');
    });
  }

  async function keep(remove = false) {
    if (!state) return;

    await run(async () => {
      setNotice('');
      setConfirmRestore(false);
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
    });
  }

  if (!editing && !state?.payload && !error && !notice) return null;
  const draft = state?.payload;

  return (
    <section className="panel draft-status" aria-label="디자인 초안 보관">
      <Disclosure line="이 기기에 7일간 암호화 보관해요">
        <p>
          현재 디자인을 이 기기에 7일 동안 보관해요. 같은 계정·가계부에서만 복원할 수 있어요. 서버의
          디자인은 저장하기 전까지 그대로예요.
        </p>
      </Disclosure>
      {draft && <p>보관한 디자인: {draft.document.title}</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {readFailed && confirmDiscard && (
        <p>읽을 수 없는 초안을 지워요. 되돌릴 수 없고, 현재 편집과 서버 디자인은 그대로예요.</p>
      )}
      {draft && confirmRestore && <p>현재 편집이 보관한 디자인으로 바뀌어요.</p>}
      <div className="draft-actions">
        {error && (
          <button disabled={busy || working} onClick={() => void reload()}>
            디자인 초안 다시 확인
          </button>
        )}
        {readFailed &&
          (confirmDiscard ? (
            <>
              <button disabled={busy || working} onClick={() => void repair()}>
                손상된 디자인 초안 삭제 확인
              </button>
              <button disabled={busy || working} onClick={() => setConfirmDiscard(false)}>
                디자인 초안 삭제 취소
              </button>
            </>
          ) : (
            <button disabled={busy || working} onClick={() => setConfirmDiscard(true)}>
              읽을 수 없는 디자인 초안 삭제
            </button>
          ))}
        {editing && (
          <button disabled={busy || working || !state} onClick={() => void keep()}>
            디자인 기기에 보관
          </button>
        )}
        {draft &&
          (confirmRestore ? (
            <>
              <button
                disabled={busy || working}
                onClick={() => {
                  onRestore(draft);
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
          ))}
        {draft && (
          <button disabled={busy || working} onClick={() => void keep(true)}>
            디자인 초안 삭제
          </button>
        )}
      </div>
    </section>
  );
}
