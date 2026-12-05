import { useState, type FormEvent } from 'react';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { usePrivacyPolicyUrl } from './usePrivacyPolicyUrl';
import { BrandMark } from '../design/BrandMark';
import { RecoveryPanel } from './RecoveryPanel';
import { useCredentialAuth } from './useCredentialAuth';
import { useAsyncAction } from '../useAsyncAction';
import { categoryAgreement, categoryConsentVersion } from '../../domain/jev-category';
import { categoryPolicySection } from '../../domain/policy-pages';
import { accountNameMaxLength, accountNameSchema } from '../../domain/contracts';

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
  const [signup, setSignup] = useState(
    () => !verifyEmail && !notice && new URLSearchParams(location.search).get('login') !== '1',
  );
  const credentials = useAsyncAction();
  const [nameMissing, setNameMissing] = useState(false);
  const busy = credentials.running;

  const [registrationUncertain, setRegistrationUncertain] = useState(false);
  const [recover, setRecover] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    credentials.clear();
    setRegistrationUncertain(false);
    const data = Object.fromEntries(new FormData(e.currentTarget));

    if (signup && !accountNameSchema.safeParse(data.name).success) {
      setNameMissing(true);
      e.currentTarget.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
      return;
    }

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
          setSignup(false);
        }}
      />
    );

  return (
    <main className="auth-layout">
      <section className="auth-story">
        <div className="brand">
          speely
          <BrandMark />
        </div>
        <span className="eyebrow">SPEND WELL. REMEMBER MORE.</span>
        <h1>
          숫자 너머,
          <br />
          우리의 일상을
          <br />
          <em>기록하는 곳.</em>
        </h1>
        <p>
          같이 모으는 소비 기록, 나답게 꾸미는 가계부.
          <br />
          오늘부터 가벼운 마음으로 시작해요.
        </p>
        <div className="paper-sample" aria-hidden="true">
          <span>DEAR DIARY</span>
          <h3>
            작은 소비에도
            <br />
            우리의 이야기가 있어요.
          </h3>
          <span className="sample-sticker">✿</span>
          <div className="tape" />
        </div>
      </section>
      <section className="auth-form">
        <span className="pill">PRIVATE BETA</span>
        {verifyEmail && (
          <p role="status">이메일 인증을 계속하려면 해당 계정으로 로그인해 주세요.</p>
        )}
        {notice && <p role="status">{notice}</p>}
        <h2>{signup ? '우리의 첫 페이지' : '다시 만나 반가워요'}</h2>
        <p>
          {signup
            ? '나만의 계정으로 만들고, 함께 쓸 사람을 초대하세요.'
            : '기록하던 일상으로 돌아가 볼까요?'}
        </p>
        <form onSubmit={submit}>
          {signup && (
            <label>
              이름
              <input
                name="name"
                autoComplete="nickname"
                required
                maxLength={accountNameMaxLength}
                placeholder="가계부에서 사용할 이름"
                aria-invalid={nameMissing}
                aria-describedby={nameMissing ? 'signup-name-error' : undefined}
                onInput={() => setNameMissing(false)}
              />
            </label>
          )}
          {signup && nameMissing && (
            <p id="signup-name-error" className="field-error">
              이름을 입력하세요.
            </p>
          )}
          <label>
            이메일
            <input
              type="email"
              name="email"
              autoComplete="email"
              required
              placeholder="hello@example.com"
            />
          </label>
          <label>
            비밀번호
            <input
              type="password"
              name="password"
              autoComplete={signup ? 'new-password' : 'current-password'}
              minLength={12}
              maxLength={128}
              required
              placeholder="12자 이상 입력하세요"
            />
          </label>
          {signup && (
            <div className="agreement">
              <label>
                <input
                  type="checkbox"
                  name="categoryConsent"
                  value={categoryConsentVersion}
                  required
                />
                {categoryAgreement}
              </label>
              <a className="detail-link" href={categoryPolicyUrl}>
                자세히
              </a>
            </div>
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
              onClick={() => {
                setSignup(false);
                credentials.clear();
                setRegistrationUncertain(false);
              }}
            >
              입력한 계정으로 로그인하기
            </button>
          </div>
        )}
        <button
          className="text-button"
          disabled={busy}
          onClick={() => {
            setSignup(!signup);
            setNameMissing(false);
            credentials.clear();
            setRegistrationUncertain(false);
          }}
        >
          {signup ? '이미 계정이 있나요? 로그인' : '처음인가요? 계정 만들기'}
        </button>
        <button className="text-button" disabled={busy} onClick={() => setRecover(true)}>
          비밀번호를 잊으셨나요?
        </button>
        <div className="privacy-note">
          <ShieldCheck size={17} />
          소비 패턴 개선 참여는 가입 후 직접 선택할 수 있어요.
        </div>
        <a className="policy-link" href={privacyPolicyUrl}>
          개인정보 처리방침
        </a>
      </section>
    </main>
  );
}
