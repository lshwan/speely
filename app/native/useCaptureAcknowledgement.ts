import { capture, isAndroid } from './capture';

type CaptureImport = { ownerId: string; captureId: string };

async function acknowledgeCapture({ ownerId, captureId }: CaptureImport): Promise<void> {
  if (!isAndroid) return;
  await capture.acknowledge({ ownerId, id: captureId });
}

/** Tells the device a captured record was imported, so it is not offered again. */
export function useCaptureAcknowledgement(): (captured: CaptureImport) => Promise<void> {
  return acknowledgeCapture;
}
