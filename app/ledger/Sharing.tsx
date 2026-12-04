import { useEffect, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import type { AccountSummary as Me, Member } from '../../domain/contracts';
import { useSharingRequests } from './useSharingRequests';

const memberLoadFailedMessage = '함께 쓰는 사람을 불러오지 못했어요. 잠시 후 다시 시도하세요.';

export function Sharing({
  group,
  me,
  onChange,
  onError,
  run,
  setNotice,
}: {
  group: string;
  me: Me;
  onChange: () => Promise<void>;
  onError: (message: string) => void;
  run: (f: () => Promise<void>) => Promise<void>;
  setNotice: (s: string) => void;
}) {
  const { loadMembers, createInvite, revokeInvite, joinInvite } = useSharingRequests();
  const [members, setMembers] = useState<Member[]>([]);
  const [token, setToken] = useState('');

  const [pending, setPending] = useState(false);
  const actionLock = useRef(false);

  async function perform(fn: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setPending(true);

    try {
      await run(fn);
    } finally {
      actionLock.current = false;
      setPending(false);
    }
  }

  useEffect(() => {
    let active = true;

    void loadMembers(group)
      .then(loadedMembers => {
        if (active) setMembers(loadedMembers);
      })
      .catch((error: unknown) => {
        if (active) onError(error instanceof Error ? error.message : memberLoadFailedMessage);
      });

    return () => {
      active = false;
    };
  }, [group, onError, loadMembers]);

  return (
    <div className="two-panels">
      <section className="panel">
        <h2>함께 쓰는 사람들</h2>
        <p className="muted">이 가계부의 소비 내역을 서로 볼 수 있어요.</p>
        {members.map(m => (
          <div className="member-row" key={m.id}>
            <span className="avatar">{m.name.slice(0, 1)}</span>
            <strong>{m.name}</strong>
            <small>{m.id === me.user.id ? '나' : '함께 기록 중'}</small>
          </div>
        ))}
        <button
          className="primary"
          disabled={pending}
          onClick={() =>
            void perform(async () => {
              setToken(await createInvite(group));
            })
          }
        >
          <Users size={17} />
          초대 코드 만들기
        </button>
        {token && (
          <div className="invite-code">
            <label>
              24시간 동안 한 번 사용할 수 있어요
              <input aria-label="초대 코드" readOnly value={token} />
            </label>
            <button
              onClick={() =>
                void navigator.clipboard
                  .writeText(token)
                  .then(() => setNotice('초대 코드를 복사했어요.'))
              }
            >
              복사
            </button>
            <button
              disabled={pending}
              onClick={() =>
                void perform(async () => {
                  await revokeInvite(group, token);
                  setToken('');
                  setNotice('초대 코드를 취소했어요. 이미 참여한 멤버는 유지됩니다.');
                })
              }
            >
              초대 코드 취소
            </button>
          </div>
        )}
      </section>
      <section className="panel">
        <h2>초대받은 가계부에 참여</h2>
        <p className="muted">상대방이 보내준 초대 코드를 입력하세요.</p>
        <form
          onSubmit={e => {
            e.preventDefault();
            const token = String(new FormData(e.currentTarget).get('token'));

            void perform(async () => {
              await joinInvite(token);
              await onChange();
              setNotice('참여했어요. 왼쪽에서 가계부를 선택하세요.');
            });
          }}
        >
          <label>
            초대 코드
            <input
              name="token"
              required
              minLength={20}
              maxLength={100}
              placeholder="초대 코드를 붙여넣으세요"
            />
          </label>
          <button className="primary" disabled={pending}>
            함께 쓰기 시작
          </button>
        </form>
      </section>
    </div>
  );
}
