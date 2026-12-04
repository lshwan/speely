import { Capacitor } from '@capacitor/core';
import { App as NativeApp } from '@capacitor/app';
import { watchNativeActivity } from './native-activity';

/** Visible means the tab is shown and, in the native shell, the Activity is in the foreground. */
export function watchAppVisibility(receive: (visible: boolean) => void): () => void {
  let nativeActive = !Capacitor.isNativePlatform();
  const report = () => receive(nativeActive && document.visibilityState === 'visible');

  const stopNative = Capacitor.isNativePlatform()
    ? watchNativeActivity(
        NativeApp,
        active => {
          nativeActive = active;
          report();
        },
        () => {
          // Without the native state, the WebView's own visibility is the best remaining signal.
          nativeActive = true;
          report();
        },
      )
    : () => {};

  document.addEventListener('visibilitychange', report);
  report();

  return () => {
    stopNative();
    document.removeEventListener('visibilitychange', report);
  };
}

/** Whether the native Activity is in the foreground; the WebView can stay visible while it is stopped. */
export function watchAppActivity(
  receive: (active: boolean) => void,
  failed: () => void,
): () => void {
  return watchNativeActivity(NativeApp, receive, failed);
}
