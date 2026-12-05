import { useState, type FormEvent } from 'react';
import { apiSend, ApiClientError } from '../api';
import { useAsyncAction } from '../useAsyncAction';
import { recoveryRequestReplySchema } from '../../domain/account-contracts';
import { acknowledgementSchema } from '../../domain/contracts';

function mayHaveChangedPassword(error: unknown): boolean {
  if (!(error instanceof ApiClientError)) return true;
  return error.status === 0 || (error.status >= 500 && error.status !== 503);
}

export function RecoveryPanel({ token, onClose }: { token?: string; onClose: () => void }) {
  const recovery = useAsyncAction();
  const [notice, setNotice] = useState(''),
    [done, setDone] = useState(false);

  const busy = recovery.running;

  const invalid = token !== undefined && !/^[a-f0-9]{64}$/.test(token);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || invalid) return;

    const form = event.currentTarget,
      data = new FormData(form);

    setNotice('');

    if (token !== undefined && data.get('newPassword') !== data.get('confirmation')) {
      recovery.fail('새 비밀번호가 서로 달라요.');
      return;
    }

    await recovery.run(async () => {
      if (token === undefined) {
        const result = await apiSend(recoveryRequestReplySchema, '/auth/recovery/request', {
          method: 'POST',
          body: { email: data.get('email') },
        });
        setNotice(result.message);
        return;
      }

      try {
        await apiSend(acknowledgementSchema, '/auth/recovery/confirm', {
          method: 'POST',
          body: { token, newPassword: data.get('newPassword') },
        });
        form.reset();
        setDone(true);
        setNotice('비밀번호를 변경했어요. 새 비밀번호로 다시 로그인해 주세요.');
      } catch (error) {
        if (!mayHaveChangedPassword(error)) throw error;
        form.reset();
        recovery.fail(
          '응답을 확인하지 못했어요. 비밀번호가 변경되었을 수 있으니 새 비밀번호로 로그인을 시도해 주세요.',
        );
      }
    });
  }

  return (
    <main className="loading">
      <section
        className="panel settings-panel"
        style={{ width: 'min(100%, 440px)', textAlign: 'left' }}
      >
        <h1>{token === undefined ? '비밀번호 찾기' : '새 비밀번호 설정'}</h1>
        <p>
          {token === undefined
            ? '가입 후 이메일 인증을 마친 계정으로 복구 안내를 받을 수 있어요.'
            : '12자 이상의 새 비밀번호를 입력하세요. 변경하면 모든 기기에서 다시 로그인해야 해요.'}
        </p>
        {invalid && (
          <p role="alert" className="error">
            복구 링크 형식이 올바르지 않아요. 메일의 링크를 다시 열어 주세요.
          </p>
        )}
        {recovery.failure && (
          <p role="alert" className="error">
            {recovery.failure}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {!done && !invalid && (
          <form onSubmit={submit}>
            {token === undefined ? (
              <label>
                가입 이메일
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  required
                  disabled={busy}
                />
              </label>
            ) : (
              <>
                <label>
                  새 비밀번호
                  <input
                    name="newPassword"
                    type="password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={128}
                    required
                    disabled={busy}
                  />
                </label>
                <label>
                  새 비밀번호 확인
                  <input
                    name="confirmation"
                    type="password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={128}
                    required
                    disabled={busy}
                  />
                </label>
              </>
            )}
            <button className="primary" disabled={busy}>
              {busy ? '처리 중…' : token === undefined ? '복구 안내 요청' : '새 비밀번호 저장'}
            </button>
          </form>
        )}
        <button className="text-button" disabled={busy} onClick={onClose}>
          로그인 화면으로 돌아가기
        </button>
      </section>
    </main>
  );
}
