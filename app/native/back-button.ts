import { Capacitor } from '@capacitor/core';
import { App as NativeApp } from '@capacitor/app';

type Handle = { remove: () => Promise<void> };

export type BackButtonBridge = {
  addListener: (event: 'backButton', receive: () => void) => Promise<Handle>;
  minimizeApp: () => Promise<void>;
};

type BackHandler = () => void;

/** What is open in the app, so Android's Back closes the layer opened last. */
export type BackStack = {
  push: (handler: BackHandler) => () => void;
  /** Runs the innermost layer's handler; false when nothing in the app is open to close. */
  handleBack: () => boolean;
};

export function createBackStack(): BackStack {
  const handlers: BackHandler[] = [];

  return {
    push(handler) {
      const entry: BackHandler = () => handler();
      handlers.push(entry);
      return () => {
        const index = handlers.lastIndexOf(entry);
        if (index !== -1) handlers.splice(index, 1);
      };
    },
    handleBack() {
      const innermost = handlers.at(-1);
      if (!innermost) return false;
      innermost();
      return true;
    },
  };
}

/** A layer's own Back handler: what its children opened closes first, then the layer itself. */
export function closeInnerLayersFirst(innerStack: BackStack, closeLayer: BackHandler): BackHandler {
  return () => {
    if (!innerStack.handleBack()) closeLayer();
  };
}

/** Back closes the innermost open layer; with nothing open, the app goes to the background. */
export function watchBackButton(bridge: BackButtonBridge, stack: BackStack): () => void {
  let alive = true;
  let handle: Handle | undefined;
  const remove = (listenerHandle: Handle) => {
    // Removing a listener of a WebView that is going away has nothing left to clean up.
    void listenerHandle.remove().catch(() => {});
  };

  const handleBackButton = () => {
    if (!alive || stack.handleBack()) return;
    // The Activity stays alive in the background, so nothing open in the app is lost.
    void bridge.minimizeApp().catch(() => {});
  };

  void bridge
    .addListener('backButton', handleBackButton)
    .then(added => {
      handle = added;
      if (!alive) remove(added);
    })
    .catch(() => {
      // Without the listener, Back falls back to Capacitor's own WebView history step.
    });

  return () => {
    alive = false;
    if (handle) remove(handle);
  };
}

/** Android's Back, routed through the app's open layers; other platforms have no Back button. */
export function watchAndroidBackButton(stack: BackStack): () => void {
  if (Capacitor.getPlatform() !== 'android') return () => {};
  return watchBackButton(NativeApp, stack);
}
