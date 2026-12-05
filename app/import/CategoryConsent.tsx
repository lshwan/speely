import { useState, type ReactNode } from 'react';
import { categoryDisclosure } from '../../domain/jev-category';
import { categoryPolicySection } from '../../domain/policy-pages';
import { usePrivacyPolicyUrl } from '../account/usePrivacyPolicyUrl';

/** Whether categorization suggestions may be requested; `offline` has no confirmed account to agree for. */
export type CategoryConsentState =
  { status: 'agreed' } | { status: 'asking'; onAgree: () => Promise<void> } | { status: 'offline' };

/** The categorization disclosure; an account that never agreed is asked here, once, before anything is sent. */
export function CategoryConsent({
  consent,
  disabled,
}: {
  consent: CategoryConsentState;
  disabled: boolean;
}) {
  const policyUrl = `${usePrivacyPolicyUrl()}#${categoryPolicySection}`;
  const details = (
    <a className="detail-link" href={policyUrl}>
      자세히
    </a>
  );

  switch (consent.status) {
    case 'agreed':
      return (
        <p className="muted">
          {categoryDisclosure} {details}
        </p>
      );
    case 'asking':
      return (
        <CategoryAgreementPrompt details={details} disabled={disabled} onAgree={consent.onAgree} />
      );
    case 'offline':
      return null;
    default: {
      const unhandled: never = consent;
      return unhandled;
    }
  }
}

function CategoryAgreementPrompt({
  details,
  disabled,
  onAgree,
}: {
  details: ReactNode;
  disabled: boolean;
  onAgree: () => Promise<void>;
}) {
  const [agreeing, setAgreeing] = useState(false);
  const [error, setError] = useState('');

  async function handleAgree() {
    setAgreeing(true);
    setError('');
    try {
      await onAgree();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '동의를 저장하지 못했어요.');
    } finally {
      setAgreeing(false);
    }
  }

  return (
    <section className="category-consent" aria-label="분류 제안 동의">
      <p>
        {categoryDisclosure} 동의 전에는 기타로 시작해요. {details}
      </p>
      <button
        type="button"
        className="secondary"
        disabled={disabled || agreeing}
        onClick={() => void handleAgree()}
      >
        동의하고 분류 제안 받기
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
