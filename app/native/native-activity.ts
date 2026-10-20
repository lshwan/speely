type Handle = { remove: () => Promise<void> };

export type NativeActivityBridge = {
  addListener: (
    event: 'appStateChange',
    receive: (state: { isActive: boolean }) => void,
  ) => Promise<Handle>;
  getState: () => Promise<{ isActive: boolean }>;
};

// WebView visibility can remain "visible" while Android's Activity is stopped.
export function watchNativeActivity(
  bridge: NativeActivityBridge,
  receive: (active: boolean) => void,
  failed: () => void,
): () => void {
  let alive = true,
    observed = false,
    handle: Handle | undefined;

  receive(false);
  const remove = (value: Handle) => {
    void value.remove().catch(() => {});
  };

  void (async () => {
    try {
      handle = await bridge.addListener('appStateChange', state => {
        if (alive) {
          observed = true;
          receive(state.isActive === true);
        }
      });

      if (!alive) {
        remove(handle);
        return;
      }

      const state = await bridge.getState();
      if (alive && !observed) receive(state.isActive === true);
    } catch {
      if (alive) {
        receive(false);
        failed();
      }
    }
  })();

  return () => {
    alive = false;
    if (handle) remove(handle);
  };
}
