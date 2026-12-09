import { useEffect, useState } from 'react';
import { apiGet } from '../api';
import { emailVerificationStatusSchema } from '../../domain/account-contracts';

type EmailVerificationOffer = 'checking' | 'offered' | 'unavailable';

/**
 * Whether settings offer email verification: hidden until the first check answers and when the
 * server reports it cannot send mail. A failed check still offers it, so its panel can retry.
 * The status is checked each time settings opens; the last answer stays shown meanwhile.
 */
export function useEmailVerificationOffered({
  userId,
  settingsOpen,
}: {
  userId: string | undefined;
  settingsOpen: boolean;
}): boolean {
  const [offer, setOffer] = useState<{ userId: string; offer: EmailVerificationOffer } | null>(
    null,
  );

  useEffect(() => {
    if (!settingsOpen || userId === undefined) return;
    let live = true;

    void apiGet(emailVerificationStatusSchema, '/account/email-verification')
      .then(status => {
        if (live) setOffer({ userId, offer: status.available ? 'offered' : 'unavailable' });
      })
      .catch(() => {
        if (live) setOffer({ userId, offer: 'offered' });
      });

    return () => {
      live = false;
    };
  }, [userId, settingsOpen]);

  return offer !== null && offer.userId === userId && offer.offer === 'offered';
}
