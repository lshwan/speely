import { prepareDeletionAttempt } from './deletion-attempts';
import { useRef, useState, type FormEvent } from 'react';
import { apiGet, apiSend, ApiClientError } from '../api';
import {
  accountDeletionConfirmation,
  deletionImpactSchema,
  deletionResultSchema,
  type AccountDeletionImpact,
} from '../../domain/account-contracts';
import { acknowledgementSchema } from '../../domain/contracts';
import { failureMessage } from '../../domain/failure-message';
import { Disclosure } from '../design/Disclosure';
import { useAsyncAction } from '../useAsyncAction';

export function AccountDeletionPanel({
  ownerId,
  onDeleted,
  onBusyChange,
}: {
  ownerId: string;
  onDeleted: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [impact, setImpact] = useState<AccountDeletionImpact | null>(null);
  const deletion = useAsyncAction({ onRunningChange: onBusyChange });
  const busy = deletion.running;

  const receipt = useRef('');
  const [uncertain, setUncertain] = useState(false);

  async function completed() {
    return (
      !!receipt.current &&
      (
        await apiSend(deletionResultSchema, '/account/deletion-result', {
          method: 'POST',
          body: { receiptToken: receipt.current },
        })
      ).completed
    );
  }

  function checkResult() {
    return deletion.run(async () => {
      if (await completed()) onDeleted();
      else
        deletion.fail(
          '삭제 완료 기록을 아직 확인하지 못했어요. 계정이 삭제되지 않았다는 뜻은 아닙니다. 잠시 후 다시 확인하세요.',
        );
    });
  }

  function preview() {
    return deletion.run(async () => {
      setImpact(await apiGet(deletionImpactSchema, '/account/deletion-impact'));
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !impact) return;

    const form = event.currentTarget,
      data = new FormData(form);

    const successors = Object.fromEntries(
      impact.groups.filter(g => g.successors.length).map(g => [g.id, String(data.get(g.id))]),
    );

    try {
      receipt.current = prepareDeletionAttempt(ownerId).receiptToken;
    } catch {
      form.reset();
      deletion.fail(
        '삭제 확인 정보를 기기에 보관하지 못해 삭제 요청을 보내지 않았어요. 저장 공간을 확인하고 다시 시도하세요.',
      );
      return;
    }

    await deletion.run(async () => {
      try {
        await apiSend(acknowledgementSchema, '/account/delete', {
          method: 'POST',
          body: {
            currentPassword: data.get('currentPassword'),
            confirmation: accountDeletionConfirmation,
            successors,
            receiptToken: receipt.current,
          },
        });

        form.reset();
        onDeleted();
      } catch (e) {
        form.reset();
        const unknown =
          !(e instanceof ApiClientError) || e.status === 0 || e.status >= 500 || e.status === 401;

        if (unknown) {
          setUncertain(true);

          try {
            if (await completed()) {
              onDeleted();
              return;
            }
          } catch {
            /* Keep the capability for an explicit completion check. */
          }
        }

        deletion.fail(
          failureMessage(e) +
            (unknown
              ? ' 삭제 여부가 아직 확실하지 않습니다. 연결을 확인하고 삭제 결과를 다시 확인하세요.'
              : ''),
        );
      }
    });
  }

  return (
    <section className="panel settings-panel account-deletion-panel" aria-label="계정 탈퇴">
      <h2>계정 탈퇴</h2>
      <Disclosure line="공유 가계부의 내 거래도 삭제돼요">
        <p>
          내가 작성한 거래가 공유 가계부에서도 삭제되어 다른 참여자의 과거 합계가 바뀝니다. 다른
          사람이 작성한 거래는 삭제하지 않습니다.
        </p>
      </Disclosure>
      {deletion.failure && (
        <p role="alert" className="error">
          {deletion.failure}
        </p>
      )}
      {uncertain && (
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => void checkResult()}
        >
          삭제 결과 다시 확인
        </button>
      )}
      {!impact ? (
        <button className="secondary" disabled={busy} onClick={() => void preview()}>
          탈퇴 전 삭제 내용 확인
        </button>
      ) : (
        <form onSubmit={submit}>
          <p>
            내 거래 {impact.ownedTransactions}건(공유 {impact.ownedSharedTransactions}건), 개인
            대시보드 {impact.personalDashboards}개를 삭제합니다. 최종 삭제 시 최신 내역을 기준으로
            처리합니다.
          </p>
          <p>
            계정과 기록은 복구할 수 없습니다. 모든 기기의 로그인이 종료되며, 이 기기의 보관한 초안과
            등록 대기함도 삭제합니다.
          </p>
          {impact.groups
            .filter(g => g.successors.length)
            .map(g => (
              <label key={g.id}>
                {g.name}의 다음 관리자
                <select name={g.id} required disabled={busy} defaultValue="">
                  <option value="" disabled>
                    함께 쓰는 참여자 선택
                  </option>
                  {g.successors.map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          <label>
            탈퇴 확인 비밀번호
            <input
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              required
              minLength={12}
              maxLength={128}
              disabled={busy}
            />
          </label>
          <label className="deletion-confirmation">
            <input type="checkbox" required disabled={busy} />내 거래 삭제와 공유 합계 변경을
            확인했습니다.
          </label>
          <button className="primary" disabled={busy}>
            {busy ? '삭제 요청 중…' : '계정과 데이터 삭제'}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => setImpact(null)}
          >
            돌아가기
          </button>
        </form>
      )}
    </section>
  );
}
