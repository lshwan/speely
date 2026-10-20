import { App as NativeApp } from '@capacitor/app';
import { watchNativeActivity } from './native-activity';
import { useEffect, useState } from 'react';
import { capture, isAndroid } from './capture';
import { readCapturedRecord, captureReadState } from '../../domain/extraction/capture-reader';
import { extractWithJev } from '../model/extraction-client';

let occupied = false;

export function useCaptureReader(ownerId: string | undefined, paused: boolean) {
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!isAndroid || !ownerId || paused) {
      setMessage('');
      return;
    }

    let stopped = false,
      nativeActive = false;

    let timer: ReturnType<typeof setTimeout>;
    let readController: AbortController | undefined;

    const active = () => !stopped && nativeActive && document.visibilityState === 'visible';

    const stopActivity = watchNativeActivity(
      NativeApp,
      value => {
        nativeActive = value;
        if (!value) readController?.abort();
      },
      () => {
        if (!stopped) setMessage('앱 활성 상태를 확인하지 못했어요. 앱을 다시 열어 주세요.');
      },
    );

    async function tick() {
      let acquired = false;

      try {
        if (!active() || occupied) return;

        occupied = true;
        acquired = true;

        const status = await capture.status();
        if (!active() || !status.enabled || !status.autoRead) return;
        const inbox = await capture.pending({ ownerId: ownerId! });
        if (!active()) return;
        window.dispatchEvent(new Event('speely-capture-updated'));
        const record = inbox.records.find(row => captureReadState(row) === 'ready');
        if (!record) return;
        if (!active()) return;
        const { attempt } = await capture.beginRead({ ownerId: ownerId!, id: record.id });
        if (!attempt || !active()) return;
        if (active()) window.dispatchEvent(new Event('speely-capture-updated'));

        try {
          readController = new AbortController();
          setMessage('수집한 결제 알림을 Jev로 읽고 있어요.');

          const saved = await readCapturedRecord({
            ownerId: ownerId!,
            record,
            stillActive: active,
            read: raw => extractWithJev(raw, undefined, readController?.signal),
            save: async (ownerId, id, result) => {
              await capture.saveExtraction({
                ownerId,
                id,
                attemptId: attempt.attemptId,
                extraction: JSON.stringify(result),
              });
            },
          });

          if (saved && active()) {
            setMessage('읽은 알림이 있어요. 설정의 확인 대기함에서 확인하세요.');
            window.dispatchEvent(new Event('speely-capture-updated'));
          }
        } catch {
          if (active()) {
            setMessage(
              attempt.readAttempts >= 3
                ? '자동 읽기를 3회 시도했어요. 확인 대기함에서 직접 다시 읽어 주세요.'
                : '자동 읽기를 완료하지 못했어요. 잠시 뒤 앱을 보고 있을 때 다시 시도합니다.',
            );
            window.dispatchEvent(new Event('speely-capture-updated'));
          }
        } finally {
          readController = undefined;
        }
      } catch {
        if (active()) setMessage('기기 확인 대기함을 읽지 못했어요.');
      } finally {
        if (acquired) occupied = false;
        if (!stopped) timer = setTimeout(() => void tick(), 10000);
      }
    }

    void tick();

    return () => {
      stopped = true;
      nativeActive = false;
      readController?.abort();
      stopActivity();
      clearTimeout(timer);
    };
  }, [ownerId, paused]);

  return message;
}
