import type { ReactNode } from 'react';
import { categoryDisclosure, categoryDisclosureLine } from '../../domain/jev-category';
import { failureMessage } from '../../domain/failure-message';
import { categoryPolicySection } from '../../domain/policy-pages';
import { usePrivacyPolicyUrl } from '../account/usePrivacyPolicyUrl';
import { Disclosure } from '../design/Disclosure';
import { useAsyncAction } from '../useAsyncAction';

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
        <Disclosure line={categoryDisclosureLine}>
          <p>
            {categoryDisclosure} {details}
          </p>
        </Disclosure>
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
  const agreement = useAsyncAction();

  async function handleAgree() {
    await agreement.run(async () => {
      try {
        await onAgree();
      } catch (caught) {
        agreement.fail(failureMessage(caught, '동의를 저장하지 못했어요.'));
      }
    });
  }

  return (
    <section className="category-consent" aria-label="분류 제안 동의">
      <p>
        {categoryDisclosure} 동의 전에는 기타로 시작해요. {details}
      </p>
      <button
        type="button"
        className="secondary"
        disabled={disabled || agreement.running}
        onClick={() => void handleAgree()}
      >
        동의하고 분류 제안 받기
      </button>
      {agreement.failure && (
        <p role="alert" className="error">
          {agreement.failure}
        </p>
      )}
    </section>
  );
}
