import { isAndroid } from './capture';

/** Whether this device can collect payment notifications: only the Android app can. */
export function useCaptureSupported(): boolean {
  return isAndroid;
}
