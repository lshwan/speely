import type { PendingImport } from '../offline/import-outbox';

/** What the user can do with a stored request: resend it now, or add to it while it waits for the session check. */
export type PendingImportAction =
  { type: 'resend'; onResend: () => Promise<void> } | { type: 'held'; onRecordMore: () => void };

/** Offers to resend, or to forget, an import request whose server result is unknown. */
export function PendingImportRecovery({
  pending,
  busy,
  action,
  onForget,
}: {
  pending: PendingImport;
  busy: boolean;
  action: PendingImportAction;
  onForget: () => Promise<void>;
}) {
  return (
    <section aria-label="보관된 등록 요청">
      <h3>보관한 등록 요청이 있어요</h3>
      <p>서버 등록 여부를 아직 확인하지 못했어요. 같은 요청 ID로 다시 보내 중복 등록을 막습니다.</p>
      {pending.payload.transactions.map(row => (
        <p key={row.clientId}>
          {row.date} · {row.merchant} · {row.amount.toLocaleString('ko-KR')}원
        </p>
      ))}
      <PendingImportActionButton action={action} busy={busy} />
      <button className="text-button" disabled={busy} onClick={() => void onForget()}>
        기기의 보관 요청 삭제
      </button>
    </section>
  );
}

function PendingImportActionButton({
  action,
  busy,
}: {
  action: PendingImportAction;
  busy: boolean;
}) {
  switch (action.type) {
    case 'resend':
      return (
        <button className="primary" disabled={busy} onClick={() => void action.onResend()}>
          보관한 요청 다시 보내기
        </button>
      );
    case 'held':
      return (
        <>
          <p role="status">다시 연결되고 로그인이 확인되면 이 요청을 한 번만 보내요.</p>
          <button className="primary" disabled={busy} onClick={action.onRecordMore}>
            소비 더 기록하기
          </button>
        </>
      );
    default: {
      const unhandled: never = action;
      return unhandled;
    }
  }
}
