import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { watchNativeAccountLinks } from '../native/native-account-links';

const linkFailureMessage = '메일 링크를 열지 못했어요. 메일에서 링크를 다시 눌러 주세요.';

const tokenAfter = (prefix: string) =>
  location.hash.startsWith(prefix) ? location.hash.slice(prefix.length) : undefined;

const clearLinkFromAddress = () =>
  history.replaceState(null, '', location.pathname + location.search);

/** Email verification and password recovery tokens from web hash links or native app links. */
export function useAccountLinks(reportError: (message: string) => void) {
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !import.meta.env.VITE_PUBLIC_WEB_ORIGIN) return;

    let active = true,
      stop: (() => void) | undefined;

    void import('@capacitor/app')
      .then(({ App: NativeApp }) => {
        if (!active) return;

        stop = watchNativeAccountLinks(
          NativeApp,
          import.meta.env.VITE_PUBLIC_WEB_ORIGIN,
          link => {
            setVerificationToken(link.kind === 'verify' ? link.token : undefined);
            setRecoveryToken(link.kind === 'recover' ? link.token : undefined);
          },
          () => reportError(linkFailureMessage),
        );
      })
      .catch(() => {
        if (active) reportError(linkFailureMessage);
      });

    return () => {
      active = false;
      stop?.();
    };
  }, []);

  const [verificationToken, setVerificationToken] = useState<string | undefined>(() =>
    tokenAfter('#verify='),
  );

  useEffect(() => {
    if (verificationToken !== undefined) clearLinkFromAddress();
  }, [verificationToken]);

  const [recoveryToken, setRecoveryToken] = useState<string | undefined>(() =>
    tokenAfter('#recover='),
  );

  useEffect(() => {
    if (recoveryToken !== undefined) clearLinkFromAddress();
  }, [recoveryToken]);

  useEffect(() => {
    const receiveLink = () => {
      const verification = tokenAfter('#verify='),
        recovery = tokenAfter('#recover=');

      if (verification !== undefined) {
        setVerificationToken(verification);
        setRecoveryToken(undefined);
      } else if (recovery !== undefined) {
        setRecoveryToken(recovery);
        setVerificationToken(undefined);
      } else return;

      clearLinkFromAddress();
    };

    addEventListener('hashchange', receiveLink);
    return () => removeEventListener('hashchange', receiveLink);
  }, []);

  return {
    verificationToken,
    recoveryToken,
    clearVerificationToken: () => setVerificationToken(undefined),
  };
}
