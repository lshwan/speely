import { forgetDeviceErasureKeys } from './device-erasure-keys';
import { forgetSelectedGroup } from '../selected-group';
import { forgetDeletionAttempts } from './deletion-attempts';
import { eraseNativeOutboxKey } from '../offline/native-outbox';
import { useEffect, useState } from 'react';
import { deleteLocalAccountStorage } from './deleted-account-storage';
import { capture, isAndroid } from '../native/capture';

export const erasureMarker = 'speely-account-erasure-owner';

export function AccountErasureGate({ ownerId, onDone }: { ownerId: string; onDone: () => void }) {
  const [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;

    void (async () => {
      try {
        localStorage.setItem(erasureMarker, ownerId);

        if (isAndroid) {
          const sources = await capture.sources();
          if (sources.ownerId === ownerId)
            await capture.configure({ ownerId, enabled: false, packages: [], senders: [] });
        }

        forgetSelectedGroup(ownerId);
        await deleteLocalAccountStorage(ownerId);
        await eraseNativeOutboxKey(ownerId);

        const { releaseLocalModels } = await import('../model/local-model');
        await releaseLocalModels();

        if (active) {
          forgetDeviceErasureKeys(ownerId);
          forgetDeletionAttempts(ownerId);
          localStorage.removeItem(erasureMarker);
          window.dispatchEvent(new Event('speely-erasure-finished'));
          onDone();
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      }
    })();

    return () => {
      active = false;
    };
  }, [ownerId, attempt]);

  return (
    <main className="auth-layout">
      <section className="auth-form">
        <h1>계정을 삭제했습니다</h1>
        <p>이 기기의 초안과 등록 대기함을 정리하고 있어요.</p>
        {error && (
          <>
            <p className="error" role="alert">
              {error}
            </p>
            <button
              className="primary"
              onClick={() => {
                setError('');
                setAttempt(a => a + 1);
              }}
            >
              기기 자료 삭제 다시 시도
            </button>
          </>
        )}
      </section>
    </main>
  );
}
