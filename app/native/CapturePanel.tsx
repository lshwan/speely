import { captureReadState } from '../../domain/extraction/capture-reader';
import { useEffect, useState, useRef } from 'react';
import { apiGet } from '../api';
import { accountSummarySchema } from '../../domain/contracts';
import { authorizeCaptureChange } from '../../domain/capture-session';
import { capture, isAndroid, type CapturedRecord } from './capture';
import { usePrivacyPolicyUrl } from '../account/usePrivacyPolicyUrl';

export function CapturePanel({
  userId,
  onReview,
}: {
  userId: string;
  onReview: (record: CapturedRecord) => void;
}) {
  const lifetime = useRef(0);
  const privacyPolicyUrl = usePrivacyPolicyUrl();

  useEffect(() => {
    lifetime.current++;
    return () => {
      lifetime.current++;
    };
  }, [userId]);

  const [notificationContentHidden, setNotificationContentHidden] = useState(false);
  const [smsPermission, setSmsPermission] = useState('prompt');
  const [notificationAccess, setNotificationAccess] = useState(false);
  const [notificationConnected, setNotificationConnected] = useState(false);

  const [autoRead, setAutoRead] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [apps, setApps] = useState<{ package: string; label: string }[]>([]);
  const [selected, setSelected] = useState<string[]>([]);

  const [senders, setSenders] = useState('');
  const [records, setRecords] = useState<CapturedRecord[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function reload(isCurrent: () => boolean = () => true) {
    const [status, sources, inbox] = await Promise.all([
      capture.status(),
      capture.sources(),
      capture.pending({ ownerId: userId }),
    ]);
    if (!isCurrent()) return;
    setSmsPermission(status.sms);
    setNotificationAccess(status.notificationAccess === true);
    setNotificationConnected(status.notificationConnected === true);
    setNotificationContentHidden(status.notificationContentHidden === true);
    setApps(sources.apps);
    setRecords(inbox.records);

    if (sources.ownerId === userId) {
      setEnabled(status.enabled);
      setAutoRead(status.autoRead);
      setSelected(sources.packages);
      setSenders(sources.senders.join(', '));
    }

    if (status.captureError)
      setError('일부 알림을 보관하지 못했어요. 대기함과 저장 공간을 확인해 주세요.');
  }

  async function reloadInbox(isCurrent: () => boolean = () => true) {
    const inbox = await capture.pending({ ownerId: userId });
    if (isCurrent()) setRecords(inbox.records);
  }

  useEffect(() => {
    if (!isAndroid) return;
    let active = true;
    const isCurrent = () => active;

    const fail = (e: Error) => {
      if (active) setError(e.message);
    };

    void reload(isCurrent).catch(fail);
    const refresh = () => void reloadInbox(isCurrent).catch(fail);
    window.addEventListener('speely-capture-updated', refresh);

    return () => {
      active = false;
      window.removeEventListener('speely-capture-updated', refresh);
    };
  }, [userId]);

  async function refreshPermission() {
    try {
      const status = await capture.status();
      setSmsPermission(status.sms);
      setNotificationAccess(status.notificationAccess === true);
      setNotificationConnected(status.notificationConnected === true);
      setNotificationContentHidden(status.notificationContentHidden === true);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!isAndroid) return null;

  return (
    <section className="panel settings-panel">
      <h2>문자·앱 알림 가져오기</h2>
      <p>
        선택한 발신자와 앱의 새 알림에서 결제 내역을 찾습니다. 원문은 이 기기에 암호화해 7일 동안
        최대 500건 보관해요. 읽을 때는 전화번호·주민등록번호·카드번호·이메일을 가린 원문을 Speely
        서버를 거쳐 외부 TypeSafe Jev API로 보내며, 서버는 원문을 저장하지 않아요. 직접 확인해
        등록한 결제 정보는 서버에 저장되고, 공유 가계부에 등록하면 참여한 사람에게 보입니다.
      </p>
      <a className="policy-link" href={privacyPolicyUrl}>
        개인정보 처리방침
      </a>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <label className="toggle-row">
        <span>새 결제 알림 모으기</span>
        <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
      </label>
      <label className="toggle-row">
        <span>앱을 보고 있을 때 자동으로 읽기</span>
        <input type="checkbox" checked={autoRead} onChange={e => setAutoRead(e.target.checked)} />
      </label>
      <p className="muted">
        앱을 보고 있을 때 모은 알림을 순서대로 Jev로 읽습니다.
        전화번호·주민등록번호·카드번호·이메일을 가린 알림 원문을 Speely 서버와 외부 TypeSafe Jev
        API로 보내며, 읽은 결과는 등록 전에 직접 확인합니다. 자동 읽기는 알림당 최대 3회 시도하며,
        첫 시도 시작 5분 뒤·두 번째 시도 시작 15분 뒤부터 앱을 보고 있을 때 재시도합니다. 앱을 껐다
        켜도 횟수는 유지돼요. 읽지 못한 알림은 원문 그대로 남아 직접 입력할 수 있어요.
      </p>
      <p aria-live="polite">문자 권한: {smsPermission === 'granted' ? '허용됨' : '허용 필요'}</p>
      {enabled && senders.trim() && smsPermission !== 'granted' && (
        <p className="muted">
          문자 권한이 없어 새 문자를 가져올 수 없어요. 수집 설정을 저장할 때 권한을 허용하거나,
          휴대폰 설정에서 Speely의 문자 권한을 확인해 주세요.
        </p>
      )}
      <button className="secondary" disabled={busy} onClick={() => void refreshPermission()}>
        문자 권한 상태 확인
      </button>
      <label>
        카드 문자 발신 번호 (쉼표로 구분)
        <input
          value={senders}
          onChange={e => setSenders(e.target.value)}
          placeholder="카드 승인 문자의 발신 번호"
        />
      </label>
      <p className="muted">
        알림을 가져올 앱을 선택하세요. 문자 앱을 선택하면 문자 알림도 가져올 수 있어요.
      </p>
      <p aria-live="polite">앱 알림 접근: {notificationAccess ? '허용됨' : '허용 필요'}</p>
      {notificationContentHidden && (
        <p role="status" className="muted">
          Android가 선택한 앱의 일부 알림 내용을 숨겨 내역을 읽지 못했어요. 문자 수신 권한을 통한
          수집이나 카드사 파일·표 가져오기를 이용해 주세요.
        </p>
      )}
      <p className="muted">
        휴대폰이 민감한 내용으로 판단한 알림은 접근 권한을 허용해도 읽을 수 없어요.
      </p>
      {notificationAccess && (
        <p aria-live="polite">
          알림 전달 연결: {notificationConnected ? '연결됨' : '연결 대기 중'}
        </p>
      )}
      {enabled && selected.length > 0 && !notificationAccess && (
        <p className="muted">
          알림 접근 권한이 없어 선택한 앱의 결제 알림을 가져올 수 없어요. 수집 설정을 저장해
          휴대폰의 알림 접근 설정에서 Speely를 허용해 주세요.
        </p>
      )}
      <button className="secondary" disabled={busy} onClick={() => void refreshPermission()}>
        알림 접근 상태 확인
      </button>
      <div className="capture-apps">
        {apps.map(app => (
          <label className="toggle-row" key={app.package}>
            <span>{app.label}</span>
            <input
              type="checkbox"
              checked={selected.includes(app.package)}
              onChange={e =>
                setSelected(
                  e.target.checked
                    ? [...selected, app.package]
                    : selected.filter(x => x !== app.package),
                )
              }
            />
          </label>
        ))}
      </div>
      <button
        className="secondary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');

          try {
            await capture.suspend({ ownerId: userId });
            setEnabled(false);
            setAutoRead(false);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        새 알림 수집 즉시 중지
      </button>
      <p className="muted">
        즉시 중지는 인터넷 연결 없이 사용할 수 있고 보관한 내역은 유지합니다. 수집 설정을 저장하려면
        로그인 상태를 확인할 수 있어야 해요.
      </p>
      <button
        className="primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');

          try {
            const started = lifetime.current;

            await authorizeCaptureChange({
              ownerId: userId,
              currentUser: async () => (await apiGet(accountSummarySchema, '/me')).user.id,
              active: () => lifetime.current === started,
              apply: async () => {
                await capture.configure({
                  ownerId: userId,
                  enabled,
                  autoRead,
                  packages: selected,
                  senders: senders
                    .split(',')
                    .map(x => x.trim())
                    .filter(Boolean),
                });
              },
            });

            if (lifetime.current !== started) return;
            if (enabled && senders.trim()) await capture.requestSmsPermission();

            if (enabled && selected.length) {
              const status = await capture.status();
              setNotificationAccess(status.notificationAccess === true);
              setNotificationConnected(status.notificationConnected === true);
              setNotificationContentHidden(status.notificationContentHidden === true);
              if (!status.notificationAccess) await capture.openNotificationSettings();
            }

            await reload();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        수집 설정 저장
      </button>
      <div className="panel-heading">
        <h3>기기의 확인 대기함</h3>
        <button onClick={() => void reloadInbox().catch(e => setError(e.message))}>새로고침</button>
      </div>
      {records.length === 0 ? (
        <p className="muted">새 결제 알림이 도착하면 여기에 모여요.</p>
      ) : (
        records.map(record => (
          <div className="rule-row" key={record.id}>
            <span>
              {new Date(record.receivedAt).toLocaleString('ko-KR')}
              <small>{record.raw.slice(0, 100)}</small>
              {Array.isArray(record.modelProgress) &&
                record.modelProgress.length > 0 &&
                captureReadState(record) !== 'done' && (
                  <small>
                    {record.modelProgress.length}개 구간을 읽었어요. 전체 구간을 읽은 뒤 결과를
                    확인할 수 있어요.
                  </small>
                )}
              {captureReadState(record) !== 'done' &&
                !!record.readAttempts &&
                !record.backgroundResume && (
                  <small>
                    {captureReadState(record) === 'exhausted'
                      ? '자동 읽기 3회 시도 · 직접 다시 읽어 주세요'
                      : `자동 읽기 ${record.readAttempts}/3회 · 다음 시도 ${new Date(record.nextReadAt ?? 0).toLocaleTimeString('ko-KR')}`}
                  </small>
                )}
            </span>
            <button onClick={() => onReview(record)}>
              {captureReadState(record) === 'done' ? '읽은 결과 확인' : '읽고 확인'}
            </button>
          </div>
        ))
      )}
    </section>
  );
}
