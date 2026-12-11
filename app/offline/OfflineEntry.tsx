import { useState } from 'react';
import { Plus } from 'lucide-react';
import { ImportDialog } from '../import/ImportDialog';

const noGroupCategories: never[] = [];

const noRows: never[] = [];

const offlineCategoryConsent = Object.freeze({ status: 'offline' as const });

/** The entry screen of an app started offline: records spending for the last confirmed account and ledger, unsent. */
export function OfflineEntry({
  ownerId,
  groupId,
  onRetry,
}: {
  ownerId: string;
  groupId: string;
  onRetry: () => void;
}) {
  const [importOpen, setImportOpen] = useState(false);

  return (
    <>
      <main className="loading offline-start">
        <strong>speely</strong>
        <span role="alert">서버에 연결하지 못해 로그인 상태를 확인할 수 없어요.</span>
        <span>
          마지막으로 로그인한 가계부에 소비를 기록해 둘 수 있어요. 기록은 이 기기에만 보관하고, 다시
          연결되어 로그인이 확인되면 보내요.
        </span>
        <button className="primary" onClick={() => setImportOpen(true)}>
          <Plus size={18} /> 오프라인으로 소비 기록
        </button>
        <button className="secondary" onClick={onRetry}>
          연결 다시 시도
        </button>
      </main>
      {importOpen && (
        <ImportDialog
          open
          group={groupId}
          userId={ownerId}
          members={[{ id: ownerId, name: '나' }]}
          rows={noRows}
          groupCategories={noGroupCategories}
          delivery="hold-until-session-check"
          categoryConsent={offlineCategoryConsent}
          onClose={() => setImportOpen(false)}
          onDone={() => setImportOpen(false)}
        />
      )}
    </>
  );
}
