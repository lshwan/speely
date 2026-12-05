import { useEffect, useState } from 'react';
import { apiSend } from '../api';
import { useAsyncAction } from '../useAsyncAction';
import { deletionResultSchema } from '../../domain/account-contracts';
import { deletionAttempts, type DeletionAttempt } from './deletion-attempts';
import { handOffAccountErasure, watchAccountErasureFinished } from './erasure-marker';

/** Earlier deletion requests on this device, and a check that hands a completed one to erasure. */
export function useDeletionRecovery() {
  const [attempts, setAttempts] = useState<DeletionAttempt[]>(() => deletionAttempts());
  const recovery = useAsyncAction();

  useEffect(() => {
    const update = () => setAttempts(deletionAttempts());
    window.addEventListener('storage', update);
    const stopWatchingErasure = watchAccountErasureFinished(update);

    return () => {
      window.removeEventListener('storage', update);
      stopWatchingErasure();
    };
  }, []);

  async function recover() {
    await recovery.run(async () => {
      for (const attempt of attempts) {
        const result = await apiSend(deletionResultSchema, '/account/deletion-result', {
          method: 'POST',
          body: { receiptToken: attempt.receiptToken },
        });
        if (!result.completed) continue;
        handOffAccountErasure(attempt.ownerId);

        setAttempts([]);
        return;
      }

      recovery.fail(
        '삭제 완료를 아직 확인하지 못했어요. 기기 자료는 유지합니다. 삭제 요청을 다시 하려면 해당 계정으로 로그인한 뒤 설정에서 진행하세요.',
      );
    });
  }

  return { attempts, busy: recovery.running, message: recovery.failure, recover };
}
