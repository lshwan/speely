import { useEffect, useEffectEvent, useState } from 'react';
import { eraseLocalAccountData, forgetErasedAccount } from './local-account-erasure';

export function useLocalAccountErasure(ownerId: string, onDone: () => void) {
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const finish = useEffectEvent(onDone);

  useEffect(() => {
    let active = true;

    void (async () => {
      try {
        await eraseLocalAccountData(ownerId);

        if (active) {
          forgetErasedAccount(ownerId);
          finish();
        }
      } catch (erasureFailure) {
        if (active)
          setError(
            erasureFailure instanceof Error ? erasureFailure.message : String(erasureFailure),
          );
      }
    })();

    return () => {
      active = false;
    };
  }, [ownerId, attempt]);

  function retry() {
    setError('');
    setAttempt(previous => previous + 1);
  }

  return { error, retry };
}
