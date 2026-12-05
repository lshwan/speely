import { useEffect, useState } from 'react';
import { apiGet } from '../api';
import { accountSummarySchema } from '../../domain/contracts';
import { capture, isAndroid } from './capture';
import {
  captureSessionTickMs,
  checkCaptureSession,
  isStoppedNoticeOver,
  stoppedCaptureOwner,
} from '../../domain/capture-session';

const captureStoppedMessage =
  '로그인 상태가 바뀌어 새 알림 수집을 멈췄어요. 보관한 내역은 유지됩니다. 다시 로그인한 뒤 설정에서 수집을 켜 주세요.';

const captureUncheckedMessage =
  '로그인 상태를 확인하지 못해 자동 읽기를 잠시 멈췄어요. 연결되면 다시 확인합니다.';

export function useCaptureSession(ownerId: string | undefined, erasingOwner: string | null) {
  const erasing = erasingOwner !== null;
  const [verifiedOwner, setVerifiedOwner] = useState<string>();
  const [message, setMessage] = useState('');
  // The account whose collection this run stopped: only it, or the signed-out screen, hears about it.
  const [stoppedOwner, setStoppedOwner] = useState<string>();

  useEffect(() => {
    if (!isAndroid || erasing) return;

    let stopped = false,
      running = false;

    const active = () => !stopped && document.visibilityState === 'visible';

    const tick = async () => {
      if (!active() || running) return;
      running = true;

      try {
        const sources = await capture.sources();
        if (!active() || !sources.ownerId) return;

        const result = await checkCaptureSession({
          ownerId: sources.ownerId,
          active,
          currentUser: async () => (await apiGet(accountSummarySchema, '/me')).user.id,
          collecting: async () => (await capture.status()).enabled,
          suspend: async ownerId => {
            await capture.suspend({ ownerId });
          },
        });

        if (!active()) return;
        setVerifiedOwner(result === 'valid' ? sources.ownerId : undefined);
        setStoppedOwner(previous =>
          stoppedCaptureOwner(previous, { ownerId: sources.ownerId, result }),
        );
        setMessage(result === 'unavailable' ? captureUncheckedMessage : '');
      } catch {
        if (active()) {
          setVerifiedOwner(undefined);
          setMessage('수집 계정 상태를 확인하지 못했어요. 설정을 확인해 주세요.');
        }
      } finally {
        running = false;
      }
    };

    void tick();
    const timer = setInterval(() => void tick(), captureSessionTickMs);

    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);

    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('focus', tick);
    };
  }, [ownerId, erasing]);

  if (
    stoppedOwner !== undefined &&
    isStoppedNoticeOver(stoppedOwner, { signedInOwner: ownerId, erasingOwner })
  )
    setStoppedOwner(undefined);

  const stoppedHere = stoppedOwner !== undefined && (!ownerId || ownerId === stoppedOwner);
  const stoppedMessage = stoppedHere ? captureStoppedMessage : '';
  return {
    verified: !isAndroid || (!erasing && !!ownerId && verifiedOwner === ownerId),
    message: message || stoppedMessage,
    stoppedMessage,
  };
}
