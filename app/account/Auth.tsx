import { useState, type FormEvent } from 'react';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { usePrivacyPolicyUrl } from './usePrivacyPolicyUrl';
import { RecoveryPanel } from './RecoveryPanel';
import { AuthLayout } from './AuthLayout';
import { AuthField } from './AuthField';
import { AuthModeSwitch } from './AuthModeSwitch';
import { useCredentialAuth } from './useCredentialAuth';
import { useAsyncAction } from '../useAsyncAction';
import { categoryAgreement, categoryConsentVersion } from '../../domain/jev-category';
import { categoryPolicySection } from '../../domain/policy-pages';
import { accountNameMaxLength } from '../../domain/contracts';
import {
  authFieldErrors,
  emailMaxLength,
  firstInvalidAuthField,
  passwordMaxLength,
  type AuthFieldErrors,
  type AuthFieldName,
  type AuthMode,
} from '../../domain/auth-fields';

const authPanelId = 'auth-panel';

const authModeTabIdPrefix = 'auth-mode';

function fieldText(value: FormDataEntryValue | null): string {
  return typeof value === 'string' ? value : '';
}

export function Auth({
  onLogin,
  verifyEmail = false,
  notice = '',
}: {
  onLogin: () => void;
  verifyEmail?: boolean;
  notice?: string;
}) {
  const { authenticate, mayHaveRegistered } = useCredentialAuth();
  const privacyPolicyUrl = usePrivacyPolicyUrl();
  const categoryPolicyUrl = `${privacyPolicyUrl}#${categoryPolicySection}`;
  const [signup, setSignup] = useState(false);
  const credentials = useAsyncAction();
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});
  const busy = credentials.running;
  const mode: AuthMode = signup ? 'sign-up' : 'sign-in';

  const [registrationUncertain, setRegistrationUncertain] = useState(false);
  const [recover, setRecover] = useState(false);

  function handleModeChange(nextMode: AuthMode) {
    setSignup(nextMode === 'sign-up');
    setFieldErrors({});
    credentials.clear();
    setRegistrationUncertain(false);
  }

  function clearFieldError(field: AuthFieldName) {
    setFieldErrors(errors => ({ ...errors, [field]: undefined }));
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    credentials.clear();
    setRegistrationUncertain(false);
    const form = e.currentTarget;
    const formData = new FormData(form);
    const errors = authFieldErrors(mode, {
      name: fieldText(formData.get('name')),
      email: fieldText(formData.get('email')),
      password: fieldText(formData.get('password')),
      categoryConsent: formData.has('categoryConsent'),
    });
    setFieldErrors(errors);
    const firstInvalid = firstInvalidAuthField(errors);
    if (firstInvalid !== undefined) {
      form.querySelector<HTMLInputElement>(`input[name="${firstInvalid}"]`)?.focus();
      return;
    }

    const data = Object.fromEntries(formData);
    await credentials.run(async () => {
      try {
        await authenticate(signup ? 'register' : 'login', data);
      } catch (err) {
        setRegistrationUncertain(signup && mayHaveRegistered(err));
        throw err;
      }
      onLogin();
    });
  }

  if (recover)
    return (
      <RecoveryPanel
        onClose={() => {
          setRecover(false);
          handleModeChange('sign-in');
        }}
      />
    );

  return (
    <AuthLayout>
      <AuthModeSwitch
        mode={mode}
        tabIdPrefix={authModeTabIdPrefix}
        panelId={authPanelId}
        disabled={busy}
        onModeChange={handleModeChange}
      />
      <div id={authPanelId} role="tabpanel" aria-labelledby={`${authModeTabIdPrefix}-${mode}`}>
        {verifyEmail && (
          <p role="status">이메일 인증을 계속하려면 해당 계정으로 로그인해 주세요.</p>
        )}
        {notice && <p role="status">{notice}</p>}
        <h1>{signup ? '우리의 첫 페이지' : '다시 만나 반가워요'}</h1>
        <form onSubmit={submit} noValidate>
          {signup && (
            <AuthField
              label="이름"
              name="name"
              autoComplete="nickname"
              required
              maxLength={accountNameMaxLength}
              placeholder="가계부에서 사용할 이름"
              error={fieldErrors.name}
              onEdit={() => clearFieldError('name')}
            />
          )}
          <AuthField
            label="이메일"
            type="email"
            name="email"
            autoComplete="email"
            required
            maxLength={emailMaxLength}
            placeholder="hello@example.com"
            error={fieldErrors.email}
            onEdit={() => clearFieldError('email')}
          />
          <AuthField
            label="비밀번호"
            type="password"
            name="password"
            autoComplete={signup ? 'new-password' : 'current-password'}
            required
            maxLength={passwordMaxLength}
            placeholder="12자 이상"
            error={fieldErrors.password}
            onEdit={() => clearFieldError('password')}
          />
          {signup && (
            <div className="agreement">
              <label>
                <input
                  type="checkbox"
                  name="categoryConsent"
                  value={categoryConsentVersion}
                  required
                  aria-invalid={fieldErrors.categoryConsent !== undefined}
                  aria-describedby={
                    fieldErrors.categoryConsent === undefined ? undefined : 'category-consent-error'
                  }
                  onInput={() => clearFieldError('categoryConsent')}
                />
                {categoryAgreement}
              </label>
              <a className="detail-link" href={categoryPolicyUrl}>
                자세히
              </a>
            </div>
          )}
          {signup && fieldErrors.categoryConsent !== undefined && (
            <p id="category-consent-error" className="field-error">
              {fieldErrors.categoryConsent}
            </p>
          )}
          {credentials.failure && (
            <p role="alert" className="error">
              {credentials.failure}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {busy ? '잠시만 기다려주세요…' : signup ? '내 가계부 만들기' : '로그인'}
            <ArrowRight size={17} />
          </button>
        </form>
        {registrationUncertain && (
          <div role="status">
            <p>가입이 완료되었을 수 있어요. 입력한 이메일과 비밀번호로 로그인을 시도해 주세요.</p>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => handleModeChange('sign-in')}
            >
              입력한 계정으로 로그인하기
            </button>
          </div>
        )}
        {signup ? (
          <p className="privacy-note">
            <ShieldCheck size={17} aria-hidden="true" />
            소비 패턴 개선 참여는 가입 후 직접 선택할 수 있어요.
          </p>
        ) : (
          <button className="text-button" disabled={busy} onClick={() => setRecover(true)}>
            비밀번호를 잊으셨나요?
          </button>
        )}
      </div>
      <a className="policy-link" href={privacyPolicyUrl}>
        개인정보 처리방침
      </a>
    </AuthLayout>
  );
}
