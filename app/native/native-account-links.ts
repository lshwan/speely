import { Capacitor } from '@capacitor/core';

type AccountLink = { kind: 'verify' | 'recover'; token: string };

type Handle = { remove: () => Promise<void> };

export type AccountLinkBridge = {
  addListener: (event: 'appUrlOpen', listener: (event: { url: string }) => void) => Promise<Handle>;
  getLaunchUrl: () => Promise<{ url: string } | undefined>;
};

// Only the configured mail website may supply a token. Never navigate to input URLs.
export function parseNativeAccountLink(
  value: string,
  origin: string | undefined,
): AccountLink | null {
  if (!origin || value.length > 2048) return null;

  try {
    const trusted = new URL(origin),
      url = new URL(value);

    if (
      trusted.protocol !== 'https:' ||
      trusted.username ||
      trusted.password ||
      trusted.pathname !== '/' ||
      trusted.search ||
      trusted.hash
    )
      return null;

    if (
      url.origin !== trusted.origin ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search
    )
      return null;
    const match = /^#(verify|recover)=([a-f0-9]{64})$/.exec(url.hash);
    return match ? { kind: match[1] as AccountLink['kind'], token: match[2] } : null;
  } catch {
    return null;
  }
}

export function watchNativeAccountLinks(
  bridge: AccountLinkBridge,
  origin: string | undefined,
  receive: (link: AccountLink) => void,
  failed: () => void,
): () => void {
  let active = true,
    handle: Handle | undefined,
    receivedLiveLink = false;

  const remove = (listener: Handle) => {
    void listener.remove().catch(() => {
      if (active) failed();
    });
  };

  void (async () => {
    try {
      handle = await bridge.addListener('appUrlOpen', ({ url }) => {
        if (!active) return;
        const link = parseNativeAccountLink(url, origin);

        if (link) {
          receivedLiveLink = true;
          receive(link);
        }
      });

      if (!active) {
        remove(handle);
        return;
      }

      const launch = await bridge.getLaunchUrl();

      // An old cold-start URL must not replace a newer link opened while fetching it.
      if (active && !receivedLiveLink && launch) {
        const link = parseNativeAccountLink(launch.url, origin);
        if (link) receive(link);
      }
    } catch {
      if (active) failed();
    }
  })();

  return () => {
    active = false;
    if (handle) remove(handle);
  };
}

/** Account links the native app is opened with; does nothing outside the native shell. */
export function watchAppAccountLinks(
  origin: string | undefined,
  receive: (link: AccountLink) => void,
  failed: () => void,
): () => void {
  if (!Capacitor.isNativePlatform() || !origin) return () => {};

  let active = true;
  let stop: (() => void) | undefined;

  void import('@capacitor/app')
    .then(({ App: NativeApp }) => {
      if (!active) return;
      stop = watchNativeAccountLinks(NativeApp, origin, receive, failed);
    })
    .catch(() => {
      if (active) failed();
    });

  return () => {
    active = false;
    stop?.();
  };
}
