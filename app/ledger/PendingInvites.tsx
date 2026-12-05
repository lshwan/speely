import { Clock } from 'lucide-react';
import type { PendingInvite } from '../../domain/contracts';

export type ShownInviteCode = { inviteId: string; token: string };

const expiryFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** The creator's open invites; only the one made on this screen shows its code, the server keeps the rest hashed. */
export function PendingInvites({
  invites,
  shownCode,
  pending,
  onCopy,
  onCancel,
}: {
  invites: readonly PendingInvite[];
  shownCode: ShownInviteCode | null;
  pending: boolean;
  onCopy: (token: string) => void;
  onCancel: (inviteId: string) => void;
}) {
  if (invites.length === 0) return null;

  return (
    <ul className="pending-invites" aria-label="대기 중인 초대 코드">
      {invites.map(invite => {
        const token = shownCode?.inviteId === invite.id ? shownCode.token : undefined;

        return (
          <li className="invite-code" key={invite.id}>
            {token ? (
              <input aria-label="초대 코드" readOnly value={token} />
            ) : (
              <span className="invite-masked" aria-label="숨긴 초대 코드">
                ••••••••
              </span>
            )}
            <small className="invite-expiry">
              <Clock size={13} aria-hidden="true" />
              {expiryFormat.format(invite.expiresAt)}까지
            </small>
            {token && <button onClick={() => onCopy(token)}>복사</button>}
            <button disabled={pending} onClick={() => onCancel(invite.id)}>
              초대 코드 취소
            </button>
          </li>
        );
      })}
    </ul>
  );
}
