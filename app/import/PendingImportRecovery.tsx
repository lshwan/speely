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
      <PendingImportStatus action={action} />
      {pending.payload.transactions.map(row => (
        <p key={row.clientId}>
          {row.date} · {row.merchant} · {row.amount.toLocaleString('ko-KR')}원
        </p>
      ))}
      <div className="import-actions">
        <PendingImportActionButton action={action} busy={busy} />
        <button className="text-button" disabled={busy} onClick={() => void onForget()}>
          기기의 보관 요청 삭제
        </button>
      </div>
    </section>
  );
}

function PendingImportStatus({ action }: { action: PendingImportAction }) {
  switch (action.type) {
    case 'resend':
      return <p>등록됐는지 아직 확인하지 못했어요. 다시 보내도 두 번 기록되지 않아요.</p>;
    case 'held':
      return <p role="status">다시 연결되고 로그인이 확인되면 한 번만 보내요.</p>;
    default: {
      const unhandled: never = action;
      return unhandled;
    }
  }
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
        <button className="primary" disabled={busy} onClick={action.onRecordMore}>
          소비 더 기록하기
        </button>
      );
    default: {
      const unhandled: never = action;
      return unhandled;
    }
  }
}
