import { describe, it, expect, vi } from 'vitest';
import {
  parseNativeAccountLink,
  watchNativeAccountLinks,
  type AccountLinkBridge,
} from '../../app/native/native-account-links';

const origin = 'https://mail.example.test',
  token = 'a'.repeat(64),
  url = `${origin}/#recover=${token}`;

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => {
    resolve = r;
  });
  return { promise, resolve };
};

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

function fixture() {
  let deliver!: (event: { url: string }) => void;

  const launch = deferred<{ url: string } | undefined>(),
    remove = vi.fn(async () => {});

  const bridge: AccountLinkBridge = {
    addListener: async (_event, listener) => {
      deliver = listener;
      return { remove };
    },
    getLaunchUrl: () => launch.promise,
  };

  const received = vi.fn(),
    failed = vi.fn(),
    stop = watchNativeAccountLinks(bridge, origin, received, failed);

  return { launch, remove, received, failed, stop, send: (url: string) => deliver({ url }) };
}

describe('native account link boundary (bridge double)', () => {
  it('accepts only exact HTTPS website root and a single valid proof fragment', () => {
    expect(parseNativeAccountLink(url, origin)).toEqual({ kind: 'recover', token });
    expect(parseNativeAccountLink(url.replace('recover', 'verify'), origin)).toEqual({
      kind: 'verify',
      token,
    });

    for (const bad of [
      url.replace('https:', 'http:'),
      url.replace('mail.example.test', 'mail.example.test.evil.test'),
      url.replace('mail.', 'user@mail.'),
      url.replace('/#', '/account#'),
      url.replace('/#', '/?next=evil#'),
      url + '&next=evil',
      url.slice(0, -1),
      url.replace(token, '%61'.repeat(64)),
      'javascript:alert(1)',
      `speely:///#recover=${token}`,
    ])
      expect(parseNativeAccountLink(bad, origin)).toBeNull();

    for (const config of [
      undefined,
      'http://mail.example.test',
      origin + '/account',
      origin + '?x=1',
      origin + '#x',
      origin.replace('mail.', 'user@mail.'),
    ])
      expect(parseNativeAccountLink(url, config)).toBeNull();
  });

  it('delivers cold-start then foreground links without a network call or navigation', async () => {
    const f = fixture();
    await flush();
    f.launch.resolve({ url });
    await flush();
    expect(f.received).toHaveBeenCalledWith({ kind: 'recover', token });

    f.send(url.replace('recover', 'verify'));
    expect(f.received).toHaveBeenLastCalledWith({ kind: 'verify', token });
    f.stop();
    expect(f.remove).toHaveBeenCalledOnce();
    expect(f.failed).not.toHaveBeenCalled();
  });

  it('does not overwrite a newer foreground link with a late startup URL', async () => {
    const f = fixture();
    await flush();
    f.send(url.replace('recover', 'verify'));
    f.launch.resolve({ url });
    await flush();
    expect(f.received).toHaveBeenCalledTimes(1);
    expect(f.received).toHaveBeenCalledWith({ kind: 'verify', token });
    f.stop();
  });

  it('ignores untrusted events and stops delivery after cleanup', async () => {
    const f = fixture();
    await flush();
    f.send(url.replace('mail.', 'evil.'));
    f.stop();
    f.launch.resolve({ url });
    f.send(url);
    await flush();
    expect(f.received).not.toHaveBeenCalled();
  });

  it('removes a listener whose registration completes after unmount', async () => {
    const registration = deferred<{ remove: () => Promise<void> }>(),
      remove = vi.fn(async () => {}),
      launch = vi.fn(async () => ({ url })),
      receive = vi.fn();

    const stop = watchNativeAccountLinks(
      { addListener: () => registration.promise, getLaunchUrl: launch },
      origin,
      receive,
      vi.fn(),
    );
    stop();
    registration.resolve({ remove });
    await flush();
    expect(remove).toHaveBeenCalledOnce();
    expect(launch).not.toHaveBeenCalled();
    expect(receive).not.toHaveBeenCalled();
  });

  it('reports bridge failure without exposing the URL or proof', async () => {
    const failed = vi.fn();

    const stop = watchNativeAccountLinks(
      {
        addListener: async () => {
          throw new Error(url);
        },
        getLaunchUrl: async () => undefined,
      },
      origin,
      vi.fn(),
      failed,
    );

    await flush();
    expect(failed).toHaveBeenCalledWith();
    stop();
  });
});
