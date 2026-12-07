import { useEffect, useState } from 'react';
import { apiGet } from '../api';
import { emailVerificationStatusSchema } from '../../domain/account-contracts';

type EmailVerificationOffer = 'checking' | 'offered' | 'unavailable';

/**
 * Whether settings offer email verification: hidden while the status is checked and when the
 * server reports it cannot send mail. A failed check still offers it, so its panel can retry.
 */
export function useEmailVerificationOffered(userId: string): boolean {
  const [offer, setOffer] = useState<EmailVerificationOffer>('checking');

  useEffect(() => {
    let live = true;

    void apiGet(emailVerificationStatusSchema, '/account/email-verification')
      .then(status => {
        if (live) setOffer(status.available ? 'offered' : 'unavailable');
      })
      .catch(() => {
        if (live) setOffer('offered');
      });

    return () => {
      live = false;
    };
  }, [userId]);

  return offer === 'offered';
}
