import { useEffect, useRef, useState } from 'react';
import { apiSend } from '../api';
import { deletionResultSchema } from '../../domain/account-contracts';
import { acknowledgementSchema } from '../../domain/contracts';
import { deviceErasureKeys, prepareDeviceErasureKey } from './device-erasure-keys';
import { deletionAttempts } from './deletion-attempts';
import { handOffAccountErasure } from './erasure-marker';

export function useDeviceErasure(userId: string | undefined, paused: boolean) {
  const registered = useRef(new Set<string>()),
    cursor = useRef(0),
    inFlight = useRef(false),
    latestCheck = useRef<(() => void) | null>(null);

  const [message, setMessage] = useState('');

  useEffect(() => {
    if (paused) return;
    let active = true;

    async function check() {
      if (!active || document.visibilityState === 'hidden' || inFlight.current) return;
      inFlight.current = true;

      try {
        let registrationFailed = false;

        if (userId) {
          try {
            const key = prepareDeviceErasureKey(userId);

            if (!registered.current.has(key.receiptToken)) {
              await apiSend(acknowledgementSchema, '/account/device-erasure-key', {
                method: 'POST',
                body: key,
              });
              registered.current.add(key.receiptToken);
            }
          } catch {
            registrationFailed = true;
          }
        }

        if (!active) return;
        // Pending explicit deletion requests retain their existing recovery UI.
        // Round robin checks one saved account per tick, bounding anonymous requests.
        const pending = new Set(deletionAttempts().map(row => row.ownerId));
        const keys = deviceErasureKeys().filter(
          row => !pending.has(row.ownerId) && (!userId || row.ownerId === userId),
        );

        if (keys.length) {
          const key = keys[cursor.current++ % keys.length];
          const result = await apiSend(deletionResultSchema, '/account/deletion-result', {
            method: 'POST',
            body: { receiptToken: key.receiptToken },
          });
          if (!active) return;

          if (result.completed === true) {
            handOffAccountErasure(key.ownerId);
            return;
          }
        }

        if (active)
          setMessage(
            registrationFailed
              ? '다른 기기의 탈퇴 확인 연결을 마치지 못했어요. 연결 후 다시 확인합니다.'
              : '',
          );
      } catch {
        if (active)
          setMessage(
            '다른 기기의 탈퇴 확인 연결을 마치지 못했어요. 연결이 돌아오면 다시 확인합니다. 기기 자료는 유지됩니다.',
          );
      } finally {
        inFlight.current = false;
        if (!active) queueMicrotask(() => latestCheck.current?.());
      }
    }

    const currentCheck = () => void check();
    latestCheck.current = currentCheck;

    void check();
    const timer = window.setInterval(() => void check(), 30000);

    const foreground = () => void check();
    window.addEventListener('online', foreground);
    document.addEventListener('visibilitychange', foreground);

    return () => {
      active = false;
      if (latestCheck.current === currentCheck) latestCheck.current = null;
      window.clearInterval(timer);
      window.removeEventListener('online', foreground);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [userId, paused]);

  return message;
}
