import { useState, type FormEvent } from 'react';
import { apiSend, setCsrf, ApiClientError } from '../api';
import { useAsyncAction } from '../useAsyncAction';
import { sessionCsrfSchema } from '../../domain/account-contracts';

export function PasswordPanel({
  onBusyChange,
  onSessionRefresh,
}: {
  onBusyChange: (busy: boolean) => void;
  onSessionRefresh: () => Promise<void>;
}) {
  const change = useAsyncAction({ onRunningChange: onBusyChange });
  const [notice, setNotice] = useState('');
  const busy = change.running;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const form = event.currentTarget,
      fields = new FormData(form);

    const currentPassword = String(fields.get('currentPassword') ?? ''),
      newPassword = String(fields.get('newPassword') ?? '');

    setNotice('');

    if (newPassword !== fields.get('confirmation')) {
      change.fail('새 비밀번호가 서로 달라요.');
      return;
    }

    await change.run(async () => {
      try {
        const result = await apiSend(sessionCsrfSchema, '/auth/password', {
          method: 'POST',
          body: { currentPassword, newPassword },
        });
        setCsrf(result.csrf);
        form.reset();
        setNotice('비밀번호를 변경했어요. 다른 기기에서는 새 비밀번호로 로그인해 주세요.');
      } catch (error) {
        if (error instanceof ApiClientError && error.status !== 0 && error.status < 500)
          throw error;
        form.reset();
        await onSessionRefresh();
        change.fail(
          '응답을 확인하지 못했어요. 비밀번호가 변경되었을 수 있어요. 다시 로그인할 때 새 비밀번호를 확인해 주세요.',
        );
      }
    });
  }

  return (
    <section className="panel settings-panel">
      <h2>비밀번호 변경</h2>
      <p>현재 기기의 로그인은 유지하고 다른 로그인 세션은 종료해요.</p>
      {change.failure && (
        <p className="error" role="alert">
          {change.failure}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <form onSubmit={submit}>
        <div className="form-grid">
          <label>
            현재 비밀번호
            <input
              type="password"
              name="currentPassword"
              autoComplete="current-password"
              required
              minLength={12}
              maxLength={128}
              disabled={busy}
            />
          </label>
          <label>
            새 비밀번호
            <input
              type="password"
              name="newPassword"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
              disabled={busy}
            />
          </label>
          <label>
            새 비밀번호 확인
            <input
              type="password"
              name="confirmation"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
              disabled={busy}
            />
          </label>
        </div>
        <button className="primary" disabled={busy}>
          {busy ? '변경 중…' : '비밀번호 변경하기'}
        </button>
      </form>
    </section>
  );
}
