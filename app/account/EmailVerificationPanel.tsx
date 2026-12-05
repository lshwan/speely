import { useEffect, useState, type FormEvent } from 'react';
import { apiGet, apiSend } from '../api';
import { emailVerificationStatusSchema } from '../../domain/account-contracts';
import { acknowledgementSchema } from '../../domain/contracts';
import { failureMessage } from '../../domain/failure-message';
import { useAsyncAction } from '../useAsyncAction';

export function EmailVerificationPanel({
  token,
  onClose,
}: {
  token?: string;
  onClose?: () => void;
}) {
  const [status, setStatus] = useState<{ available: boolean; verified: boolean } | null>(null),
    [notice, setNotice] = useState('');

  const verification = useAsyncAction();
  const busy = verification.running;
  const { fail, clear } = verification;

  const [confirmed, setConfirmed] = useState(false);

  const [lookup, setLookup] = useState(0),
    [loading, setLoading] = useState(true);

  const invalid = token !== undefined && !/^[a-f0-9]{64}$/.test(token);

  useEffect(() => {
    let live = true;
    setLoading(true);
    clear();

    void apiGet(emailVerificationStatusSchema, '/account/email-verification')
      .then(s => {
        if (live) setStatus(s);
      })
      .catch((error: unknown) => {
        if (live) fail(failureMessage(error));
      })
      .finally(() => {
        if (live) setLoading(false);
      });

    return () => {
      live = false;
    };
  }, [lookup, fail, clear]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || invalid || !status?.available) return;

    const form = event.currentTarget,
      fields = new FormData(form);

    setNotice('');

    await verification.run(async () => {
      if (token !== undefined) {
        await apiSend(acknowledgementSchema, '/account/email-verification/confirm', {
          method: 'POST',
          body: { token },
        });
        setStatus({ available: true, verified: true });
        setConfirmed(true);
        setNotice('이메일 인증을 완료했어요. 비밀번호를 잊어도 이 이메일로 복구할 수 있어요.');
      } else {
        await apiSend(acknowledgementSchema, '/account/email-verification/request', {
          method: 'POST',
          body: { currentPassword: fields.get('currentPassword') },
        });
        setNotice(
          '가입 이메일로 인증 메일을 보냈어요. 30분 안에 링크를 열고 인증을 완료해 주세요.',
        );
      }
    });
    form.reset();
  }

  return (
    <section className="panel settings-panel">
      <h2>이메일 인증</h2>
      <p>비밀번호를 잊었을 때 계정을 복구할 수 있도록 가입 이메일을 확인하세요.</p>
      {verification.failure && (
        <p role="alert" className="error">
          {verification.failure}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {invalid ? (
        <p role="alert" className="error">
          인증 링크 형식이 올바르지 않아요. 메일의 링크를 다시 열어 주세요.
        </p>
      ) : status?.verified && (token === undefined || confirmed) ? (
        <p role="status">이메일 인증 완료</p>
      ) : !status ? (
        loading ? (
          <p>인증 상태를 확인하고 있어요.</p>
        ) : (
          <button className="secondary" onClick={() => setLookup(value => value + 1)}>
            인증 상태 다시 확인
          </button>
        )
      ) : !status.available ? (
        <p role="status">이메일 인증 발송을 준비 중이에요. 준비되면 여기서 인증할 수 있어요.</p>
      ) : (
        <form onSubmit={submit}>
          {token === undefined ? (
            <label>
              인증 요청용 현재 비밀번호
              <input
                type="password"
                name="currentPassword"
                autoComplete="current-password"
                minLength={12}
                maxLength={128}
                required
                disabled={busy}
              />
            </label>
          ) : (
            <p>이 메일의 인증 대상 계정으로 로그인했는지 확인한 뒤 아래 버튼을 눌러 주세요.</p>
          )}
          <button className="primary" disabled={busy}>
            {busy ? '처리 중…' : token === undefined ? '인증 메일 요청' : '이 이메일 인증하기'}
          </button>
        </form>
      )}
      {onClose && (
        <button className="text-button" disabled={busy} onClick={onClose}>
          가계부로 돌아가기
        </button>
      )}
    </section>
  );
}
