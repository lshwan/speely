import { useEffect, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import type { AccountSummary as Me, Member, PendingInvite } from '../../domain/contracts';
import { useSharingRequests } from './useSharingRequests';
import { PendingInvites, type ShownInviteCode } from './PendingInvites';
import { JoinLedgerForm } from './JoinLedgerForm';

const memberLoadFailedMessage = '함께 쓰는 사람을 불러오지 못했어요. 잠시 후 다시 시도하세요.';

const inviteLoadFailedMessage = '초대 코드를 불러오지 못했어요. 잠시 후 다시 시도하세요.';

const joinFailedMessage = '참여하지 못했어요. 잠시 후 다시 시도하세요.';

export function Sharing({
  group,
  me,
  busy,
  onChange,
  onError,
  run,
  setNotice,
}: {
  group: string;
  me: Me;
  /** Another action of the shell is running, so `run` would refuse this one. */
  busy: boolean;
  onChange: () => Promise<void>;
  onError: (message: string) => void;
  run: (f: () => Promise<void>) => Promise<void>;
  setNotice: (s: string) => void;
}) {
  const { loadMembers, loadInvites, createInvite, revokeInvite, joinInvite } = useSharingRequests();
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [shownCode, setShownCode] = useState<ShownInviteCode | null>(null);
  const [joinRefusal, setJoinRefusal] = useState<string | null>(null);

  const [performing, setPerforming] = useState(false);
  const pending = performing || busy;
  const actionLock = useRef(false);
  const inviteChangeCount = useRef(0);

  async function perform(fn: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setPerforming(true);

    try {
      await run(fn);
    } finally {
      actionLock.current = false;
      setPerforming(false);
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

    // A list read before a create or cancel finished would drop or revive that invite: read it again.
    async function loadCurrentInvites(): Promise<void> {
      const changesBefore = inviteChangeCount.current;
      const loadedInvites = await loadInvites(group);
      if (!active) return;
      if (inviteChangeCount.current !== changesBefore) return loadCurrentInvites();
      setInvites(loadedInvites);
    }

    loadCurrentInvites().catch((error: unknown) => {
      if (active) onError(error instanceof Error ? error.message : inviteLoadFailedMessage);
    });

    return () => {
      active = false;
    };
  }, [group, onError, loadMembers, loadInvites]);

  function handleCancel(inviteId: string) {
    void perform(async () => {
      await revokeInvite(group, inviteId);
      inviteChangeCount.current += 1;
      setInvites(current => current.filter(invite => invite.id !== inviteId));
      setShownCode(current => (current?.inviteId === inviteId ? null : current));
      setNotice('초대 코드를 취소했어요. 이미 참여한 멤버는 유지됩니다.');
    });
  }

  function handleCopy(token: string) {
    void navigator.clipboard.writeText(token).then(() => setNotice('초대 코드를 복사했어요.'));
  }

  function handleJoin(token: string) {
    setJoinRefusal(null);
    void perform(async () => {
      try {
        await joinInvite(token);
      } catch (error: unknown) {
        setJoinRefusal(error instanceof Error && error.message ? error.message : joinFailedMessage);
        return;
      }
      await onChange();
      setNotice('참여했어요. 왼쪽에서 가계부를 선택하세요.');
    });
  }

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
              const created = await createInvite(group);
              inviteChangeCount.current += 1;
              setInvites(current => [...current, { id: created.id, expiresAt: created.expiresAt }]);
              setShownCode({ inviteId: created.id, token: created.token });
            })
          }
        >
          <Users size={17} />
          초대 코드 만들기
        </button>
        <PendingInvites
          invites={invites}
          shownCode={shownCode}
          pending={pending}
          onCopy={handleCopy}
          onCancel={handleCancel}
        />
      </section>
      <section className="panel">
        <h2>초대받은 가계부에 참여</h2>
        <p className="muted">상대방이 보내준 초대 코드를 입력하세요.</p>
        <JoinLedgerForm pending={pending} refusal={joinRefusal} onJoin={handleJoin} />
      </section>
    </div>
  );
}
