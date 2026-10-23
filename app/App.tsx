import { EmailVerificationPanel } from './account/EmailVerificationPanel';
import { RecoveryPanel } from './account/RecoveryPanel';
import { useAccountLinks } from './account/useAccountLinks';
import { useDeviceErasure } from './account/useDeviceErasure';
import { selectedGroup, rememberSelectedGroup, forgetSelectedGroup } from './selected-group';
import { useCaptureSession } from './native/useCaptureSession';
import { AccountDeletionPanel } from './account/AccountDeletionPanel';
import { AccountErasureGate, erasureMarker } from './account/AccountErasureGate';
import { DesignSaveRecovery } from './design/DesignSaveRecovery';
import {
  prepareDesignSave,
  finishDesignSave,
  loadDesignSaves,
  sameDesignRequest,
} from './offline/design-save-queue';
import type { DesignDraft } from './offline/design-drafts';
import { ConflictPanel } from './ledger/ConflictPanel';
import { DesignDraftPanel } from './design/DesignDraftPanel';
import { useDesignGenerator } from './design/useDesignGenerator';
import { CategorySelect, categoryLabel } from './ledger/CategorySelect';
import { PasswordPanel } from './account/PasswordPanel';
import { GroupCategoriesPanel } from './ledger/GroupCategoriesPanel';
import { PeopleFields } from './ledger/PeopleFields';
import { useCaptureReader } from './native/useCaptureReader';
import { useLiveRefresh } from './ledger/useLiveRefresh';
import { keepUnsavedRows } from '../domain/unsaved-rows';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCheck,
  ChevronDown,
  CreditCard,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  Palette,
  Plus,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { api, apiGet, ApiClientError, setCsrf } from './api';
import { z } from 'zod';
import {
  transactionInputSchema,
  widgetSchema,
  accountSummarySchema,
  memberSchema,
  type AccountSummary as Me,
  type Member,
  type Dashboard,
  type Transaction,
  type Widget,
  type GroupCategory,
} from '../domain/contracts';
import { newWidget, template } from '../domain/templates';
import { widgetInk } from '../domain/widget-ink';
import { bounds, selectTransactions, summarize, seoulDate } from '../domain/ledger';
import { chatDisclosure } from '../domain/jev-chat';
import { designDisclosure, designRequestLimit } from '../domain/jev-design-guard';
import { redactIdentifiers } from '../domain/extraction/extraction';
import './style.css';
import { ImportDialog } from './import/ImportDialog';
import { RulesPanel } from './ledger/RulesPanel';
import { CapturePanel } from './native/CapturePanel';
import { capture, isAndroid, type CapturedRecord } from './native/capture';

type Saved = { id: string; revision: number; document: Dashboard };

type TransactionConflict = {
  local: Transaction;
  latest: Transaction | null;
  mode: 'confirm' | 'people';
};

type Page = 'dashboard' | 'transactions' | 'review' | 'share' | 'chat' | 'settings';

/** What a ledger refresh does with the saved diary design: keep it, take the server's, or take it only while nothing is being edited. */
type DesignRefresh = 'keep' | 'replace' | 'unless-edited';

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;

const inspectorClearancePx = 16;

const themeNames = {
  paper: '종이 위의 일상',
  peach: '복숭아 다이어리',
  sage: '초록의 여유',
  midnight: '조용한 밤',
};

function BrandMark() {
  return (
    <span aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        width="1em"
        height="1em"
        style={{ display: 'block' }}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        focusable="false"
      >
        <path d="M12 1v22M1 12h22M4.22 4.22l15.56 15.56M4.22 19.78L19.78 4.22" />
      </svg>
    </span>
  );
}

function Auth({ onLogin, verifyEmail = false }: { onLogin: () => void; verifyEmail?: boolean }) {
  const [signup, setSignup] = useState(
    () => !verifyEmail && new URLSearchParams(location.search).get('login') !== '1',
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [registrationUncertain, setRegistrationUncertain] = useState(false);
  const [recover, setRecover] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setRegistrationUncertain(false);
    const data = Object.fromEntries(new FormData(e.currentTarget));

    try {
      const result = await api<{ csrf: string }>(
        `/auth/${signup ? 'register' : 'login'}`,
        'POST',
        data,
      );
      setCsrf(result.csrf);
      onLogin();
    } catch (err) {
      setError(String((err as Error).message));
      setRegistrationUncertain(
        signup &&
          (!(err instanceof ApiClientError) ||
            err.status === 0 ||
            err.status === 409 ||
            err.status >= 500),
      );
    } finally {
      setBusy(false);
    }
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
                maxLength={40}
                placeholder="가계부에서 사용할 이름"
              />
            </label>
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
          {error && (
            <p role="alert" className="error">
              {error}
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
                setError('');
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
            setError('');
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
      </section>
    </main>
  );
}

function WidgetBody({
  widget,
  rows,
  groupCategories,
}: {
  widget: Widget;
  rows: Transaction[];
  groupCategories: GroupCategory[];
}) {
  const selected = selectTransactions(rows, widget.query);
  const stats = summarize(selected);

  if (widget.kind === 'total')
    return (
      <>
        <span className="widget-kicker">TOTAL SPENT</span>
        <div className="big-money">
          {stats.total.toLocaleString('ko-KR')}
          <small>원</small>
        </div>
        <p className="muted">
          {stats.count
            ? `${stats.count}건의 기록 · 분류 확인 ${stats.pending}건`
            : '첫 소비 기록을 기다리고 있어요'}
        </p>
      </>
    );

  if (widget.kind === 'note')
    return <p className="note-content">{widget.content || '여기에 나만의 이야기를 적어보세요.'}</p>;
  if (widget.kind === 'sticker')
    return <div className="sticker-content">{widget.content || '✿'}</div>;

  if (widget.kind === 'receipt')
    return (
      <div className="receipt">
        <div className="receipt-heading">LITTLE MOMENTS, LITTLE SPENDS</div>
        {selected.length ? (
          [...selected]
            .sort((a, b) => b.date.localeCompare(a.date))
            .slice(0, 8)
            .map(t => (
              <div className="receipt-row" key={t.id}>
                <span>
                  {t.merchant}
                  <small>
                    {t.date.slice(5)} · {categoryLabel(t, groupCategories)}
                  </small>
                </span>
                <strong>
                  {t.kind === 'refund' ? '-' : ''}
                  {won(t.amount)}
                </strong>
              </div>
            ))
        ) : (
          <p className="empty-small">소비를 가져오면 영수증이 채워져요.</p>
        )}
        <div className="receipt-total">
          <span>TOTAL</span>
          <strong>{won(stats.total)}</strong>
        </div>
        <div className="barcode" />
        <span className="receipt-footer">THANK YOU FOR YOUR LITTLE RECORDS</span>
      </div>
    );

  if (widget.kind === 'bars') {
    const grouped = new Map<string, { label: string; amount: number }>();

    for (const row of selected) {
      const key = row.groupCategoryId ?? row.category;

      grouped.set(key, {
        label: categoryLabel(row, groupCategories),
        amount:
          (grouped.get(key)?.amount ?? 0) + (row.kind === 'refund' ? -row.amount : row.amount),
      });
    }

    const entries = [...grouped].sort((a, b) => b[1].amount - a[1].amount);
    const max = Math.max(...entries.map(([, value]) => Math.abs(value.amount)), 1);

    return (
      <div className="bars">
        {entries.length ? (
          entries.map(([key, value]) => (
            <div key={key}>
              <div className="bar-label">
                <span>{value.label}</span>
                <strong>{won(value.amount)}</strong>
              </div>
              <div className="bar-track">
                <div style={{ width: `${(Math.abs(value.amount) / max) * 100}%` }} />
              </div>
            </div>
          ))
        ) : (
          <p className="empty-small">
            내역을 분류하면
            <br />
            소비의 모양이 보여요.
          </p>
        )}
      </div>
    );
  }

  if (widget.kind === 'gauge') {
    const percent = Math.max(0, Math.min(100, (stats.total / (widget.budget ?? 1)) * 100));

    return (
      <div className="gauge">
        <div
          className="gauge-circle"
          style={{ background: `conic-gradient(#78896d ${percent}%, #e6e4dc 0)` }}
        >
          <span>
            {Math.round(percent)}
            <small>%</small>
          </span>
        </div>
        <p>
          {won(stats.total)} / {won(widget.budget ?? 0)}
        </p>
      </div>
    );
  }

  const [from] = bounds(widget.query, new Date());
  const date = widget.query.period === 'all' ? seoulDate(new Date()) : from;

  const [year, month] = date.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();

  return (
    <>
      <div className="calendar-month">
        {year}년 {month}월 <span>작은 날들의 기록</span>
      </div>
      <div className="calendar">
        {['일', '월', '화', '수', '목', '금', '토'].map(d => (
          <span className="day-name" key={d}>
            {d}
          </span>
        ))}
        {Array.from({ length: start }, (_, i) => (
          <span key={`blank${i}`} />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const key = `${year}-${String(month).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`;

          return (
            <div className={key === seoulDate(new Date()) ? 'today' : ''} key={key}>
              <span>{i + 1}</span>
              {stats.byDay[key] !== undefined && (
                <small>{stats.byDay[key].toLocaleString('ko-KR')}</small>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

function App() {
  const [erasingOwner, setErasingOwner] = useState<string | null>(() =>
    localStorage.getItem(erasureMarker),
  );

  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const [page, setPage] = useState<Page>('dashboard');

  const [members, setMembers] = useState<Member[]>([]);
  const [groupCategories, setGroupCategories] = useState<GroupCategory[]>([]);
  const [settledLedgerScope, setSettledLedgerScope] = useState<string | null>(null);

  const [group, setGroup] = useState('');
  const [rows, setRows] = useState<Transaction[]>([]);
  const [saved, setSaved] = useState<Saved | null>(null);

  const [doc, setDoc] = useState<Dashboard>(() => template('paper'));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const { verificationToken, recoveryToken, clearVerificationToken } = useAccountLinks(setError);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [loadedLedgerScope, setLoadedLedgerScope] = useState<string | null>(null);
  const refreshVersion = useRef(0);
  const userRefreshes = useRef(0);
  const inspectorRef = useRef<HTMLElement>(null);
  const unsavedRowIds = useRef<ReadonlySet<string>>(new Set());
  const [pendingDesign, setPendingDesign] = useState<Dashboard | null>(null);

  const latestDoc = useRef(doc);
  latestDoc.current = doc;

  const designInUse = useRef(false);

  const unsavedDesignId = useRef(crypto.randomUUID());
  const [saveQueueVersion, setSaveQueueVersion] = useState(0);
  const rejectedSave = useRef<DesignDraft | null>(null);
  const pendingSave = useRef<{ id: string; revision: number; document: Dashboard } | null>(null);
  const [designConflict, setDesignConflict] = useState<{ id: string; latest: Saved | null } | null>(
    null,
  );
  const [transactionConflict, setTransactionConflict] = useState<TransactionConflict | null>(null);
  const [importCapture, setImportCapture] = useState<CapturedRecord | undefined>();

  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  // Opening the inspector or reordering widgets moves no focus, so no focus event re-checks it.
  useLayoutEffect(() => {
    if (document.activeElement instanceof HTMLElement)
      revealFromUnderInspector(document.activeElement);
  }, [selected, doc.widgets]);

  const [importOpen, setImportOpen] = useState(false);
  const [importRetained, setImportRetained] = useState(false);
  const [busy, setBusy] = useState(false);

  const deviceErasureMessage = useDeviceErasure(
    me?.user.id,
    !!erasingOwner || loading || sessionUnavailable,
  );
  const captureSession = useCaptureSession(me?.user.id, !!erasingOwner);
  const captureMessage = useCaptureReader(
    erasingOwner || !captureSession.verified ? undefined : me?.user.id,
    importOpen,
  );

  const scope = useRef('');
  scope.current = `${me?.user.id ?? ''}:${group}`;
  const ledgerLoading = group !== '' && settledLedgerScope !== scope.current;
  const generateDesign = useDesignGenerator(scope.current);

  designInUse.current = dirty || editing || !!designConflict || !!pendingDesign;

  const sessionRequestPending = useRef(false);

  async function loadMe() {
    if (sessionRequestPending.current) return;
    sessionRequestPending.current = true;
    setSessionUnavailable(false);

    try {
      const data = await apiGet(accountSummarySchema, '/me');
      setCsrf(data.csrf);
      setMe(data);
      setGroup(g => selectedGroup(data.user.id, data.groups, g));
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 401) {
        setMe(null);
        setCsrf('');
      } else {
        setSessionUnavailable(true);
        setError((e as Error).message);
      }
    } finally {
      sessionRequestPending.current = false;
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!erasingOwner) void loadMe();
    const recover = (event: Event) => setErasingOwner((event as CustomEvent<string>).detail);
    window.addEventListener('speely-account-erasure', recover);
    return () => window.removeEventListener('speely-account-erasure', recover);
  }, []);

  useEffect(() => {
    if (me || loading || !sessionUnavailable || erasingOwner) return;

    const reconnect = () => {
      setLoading(true);
      void loadMe();
    };

    window.addEventListener('online', reconnect);
    return () => window.removeEventListener('online', reconnect);
  }, [me, loading, sessionUnavailable, erasingOwner]);

  useEffect(() => {
    unsavedDesignId.current = crypto.randomUUID();
    setDesignConflict(null);
    setTransactionConflict(null);
  }, [group, me?.user.id]);

  useEffect(() => {
    if (page !== 'chat') return;
    const viewport = window.visualViewport;

    const resize = () => {
      const height = `${Math.round(viewport?.height ?? window.innerHeight)}px`;

      if (document.documentElement.style.getPropertyValue('--visible-height') !== height)
        document.documentElement.style.setProperty('--visible-height', height);
    };

    resize();
    viewport?.addEventListener('resize', resize);
    window.addEventListener('resize', resize);

    return () => {
      viewport?.removeEventListener('resize', resize);
      window.removeEventListener('resize', resize);
    };
  }, [page]);

  async function refresh(g = group, design: DesignRefresh = 'keep', signal?: AbortSignal) {
    if (!g || scope.current !== `${me?.user.id ?? ''}:${g}`) return;
    const startedScope = scope.current;
    const version = ++refreshVersion.current;
    const startedDoc = latestDoc.current;
    const isCurrent = () => scope.current === startedScope && refreshVersion.current === version;
    const isLive = design === 'unless-edited';
    if (!isLive) userRefreshes.current++;

    try {
      const [transactions, dashboards, groupMembers, categories] = await Promise.all([
        api<Transaction[]>(`/groups/${g}/transactions`, 'GET', undefined, signal),
        design === 'keep'
          ? Promise.resolve(null)
          : api<Saved[]>(`/groups/${g}/dashboards`, 'GET', undefined, signal),
        apiGet(z.array(memberSchema), `/groups/${g}/members`, signal),
        api<GroupCategory[]>(`/groups/${g}/categories`, 'GET', undefined, signal),
      ]);
      if (!isCurrent()) return;
      setRefreshFailed(false);
      setLoadedLedgerScope(startedScope);
      setRows(current => keepUnsavedRows(transactions, current, unsavedRowIds.current));
      setMembers(groupMembers);
      setGroupCategories(categories);

      // Unsaved or in-flight design edits win over another device's saved design until they are settled.
      const designUntouched =
        !designInUse.current && !pendingSave.current && latestDoc.current === startedDoc;

      if (dashboards && (design === 'replace' || designUntouched)) {
        setSaved(dashboards[0] ?? null);
        setDoc(dashboards[0]?.document ?? template('paper'));
        setDirty(false);
      }
    } catch (error) {
      if (!isCurrent() || signal?.aborted) return;
      setRefreshFailed(true);
      throw error;
    } finally {
      if (!isLive) userRefreshes.current--;
    }
  }

  /** A poll never supersedes a refresh or write the user started, and a refused session leads back to sign-in. */
  async function refreshLive(signal: AbortSignal) {
    if (busy || userRefreshes.current > 0) return;

    try {
      await refresh(group, 'unless-edited', signal);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        setMe(null);
        setCsrf('');
        return;
      }

      if (error instanceof ApiClientError && [403, 404].includes(error.status)) void loadMe();
      throw error;
    }
  }

  function editRow(id: string, patch: Partial<Transaction>) {
    unsavedRowIds.current = new Set([...unsavedRowIds.current, id]);
    setRows(current => current.map(row => (row.id === id ? { ...row, ...patch } : row)));
  }

  useLiveRefresh(me && group && !ledgerLoading ? scope.current : undefined, refreshLive);

  useEffect(() => {
    window.scrollTo(0, 0);
    setLoadedLedgerScope(null);
    setRefreshFailed(false);
    pendingSave.current = null;
    rejectedSave.current = null;
    setPendingDesign(null);
    unsavedRowIds.current = new Set();
    setRows([]);
    setMembers([]);
    setGroupCategories([]);
    setSaved(null);
    setDoc(template('paper'));
    setDirty(false);
    setSelected(null);
    setEditing(false);
    setImportRetained(false);
    setImportOpen(false);
    setImportCapture(undefined);
    const startedScope = scope.current;
    let isCurrentLoad = true;

    if (group)
      void refresh(group, 'replace')
        .catch(e => {
          if (isCurrentLoad) setError(e.message);
        })
        .finally(() => {
          if (isCurrentLoad) setSettledLedgerScope(startedScope);
        });

    return () => {
      isCurrentLoad = false;
      setSettledLedgerScope(current => (current === startedScope ? null : current));
    };
  }, [group, me?.user.id]);

  useEffect(() => {
    if (me?.groups.some(g => g.id === group)) rememberSelectedGroup(me.user.id, group);
  }, [group, me]);

  async function run(fn: () => Promise<void>) {
    setError('');
    setNotice('');
    setBusy(true);

    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    if (!me) return;
    if (isAndroid)
      await capture.configure({ ownerId: me.user.id, enabled: false, packages: [], senders: [] });
    await api('/auth/logout', 'POST');
    forgetSelectedGroup(me.user.id);

    scope.current = '';
    setCsrf('');
    setSessionUnavailable(false);
    setMe(null);
    setRows([]);
    setMembers([]);
    setGroup('');
    setPage('dashboard');
    setNotice('');
    setImportRetained(false);
    setImportOpen(false);
    setImportCapture(undefined);

    const { releaseLocalModels } = await import('./model/local-model');
    await releaseLocalModels();
  }

  function update(next: Dashboard) {
    latestDoc.current = next;
    setDoc(next);
    setDirty(true);
  }

  function revealFromUnderInspector(focused: HTMLElement) {
    const sheet = inspectorRef.current?.getBoundingClientRect();
    if (!sheet || !focused.closest('.widget-tools')) return;
    const box = focused.getBoundingClientRect();
    const isCovered =
      box.bottom > sheet.top &&
      box.top < sheet.bottom &&
      box.right > sheet.left &&
      box.left < sheet.right;
    // Focus never scrolls a control that is already inside the viewport, even under the sheet.
    if (isCovered) window.scrollBy({ top: box.bottom - sheet.top + inspectorClearancePx });
  }

  function updateWidget(id: string, patch: Partial<Widget>) {
    update({ ...doc, widgets: doc.widgets.map(w => (w.id === id ? { ...w, ...patch } : w)) });
  }

  function applyTransaction(value: Transaction) {
    unsavedRowIds.current = new Set([...unsavedRowIds.current].filter(id => id !== value.id));
    // Preserve unrelated edits while updating the original and its linked refunds.
    setRows(current =>
      current.map(row =>
        row.id === value.id
          ? value
          : row.refundOf === value.id
            ? {
                ...row,
                category: value.category,
                groupCategoryId: value.groupCategoryId,
                payerId: value.payerId,
                consumerId: value.consumerId,
              }
            : row,
      ),
    );
  }

  async function readTransactionConflict(conflict: TransactionConflict) {
    const startedScope = scope.current;
    const latest = (await api<Transaction[]>(`/groups/${group}/transactions`)).find(
      row => row.id === conflict.local.id,
    );
    if (scope.current !== startedScope) return;
    if (!latest) throw new Error('충돌한 내역을 찾지 못했어요. 입력한 내용은 유지됩니다.');
    setTransactionConflict({ ...conflict, latest });
  }

  async function saveTransaction(transaction: Transaction, mode: 'confirm' | 'people') {
    const startedScope = scope.current;
    ++refreshVersion.current;

    try {
      const people = {
        revision: transaction.revision,
        payerId: transaction.payerId ?? null,
        consumerId: transaction.consumerId ?? null,
      };

      const result = await api<Transaction>(
        `/groups/${group}/transactions/${transaction.id}${mode === 'people' ? '/people' : ''}`,
        mode === 'people' ? 'PUT' : 'PATCH',
        mode === 'people'
          ? people
          : {
              ...people,
              category: transaction.category,
              groupCategoryId: transaction.groupCategoryId ?? null,
            },
      );
      if (scope.current !== startedScope) return;

      ++refreshVersion.current;
      applyTransaction(result);
      setTransactionConflict(null);
      setNotice(mode === 'people' ? '사람 정보를 저장했어요.' : '분류를 확인했어요.');
    } catch (error) {
      if (
        error instanceof ApiClientError &&
        error.status === 409 &&
        scope.current === startedScope
      ) {
        const conflict: TransactionConflict = { local: transaction, latest: null, mode };
        setTransactionConflict(conflict);

        try {
          await readTransactionConflict(conflict);
        } catch {
          /* User can retry the read; keep the submitted values. */
        }

        throw new Error('다른 기기에서 바뀐 내역과 요청 값을 확인하고 사용할 내용을 선택하세요.');
      }

      throw error;
    }
  }

  async function readDesignConflict(id: string) {
    const startedScope = scope.current;
    const dashboards = await api<Saved[]>(`/groups/${group}/dashboards`);
    if (scope.current !== startedScope) return;
    const latest = dashboards.find(item => item.id === id);
    if (!latest) throw new Error('충돌한 디자인을 찾지 못했어요. 현재 편집은 유지됩니다.');
    setDesignConflict({ id, latest });
  }

  async function saveRecovered() {
    await save(undefined, true);
  }

  async function acceptLatestDesign() {
    if (!designConflict?.latest) return;

    const startedScope = scope.current,
      latest = designConflict.latest;

    const queued = (await loadDesignSaves(me!.user.id, group)).find(
      row => rejectedSave.current && sameDesignRequest(row.payload, rejectedSave.current),
    );

    if (queued) {
      if (!rejectedSave.current || !sameDesignRequest(queued.payload, rejectedSave.current))
        throw new Error('다른 창에서 저장 요청을 바꿨어요. 저장 요청을 다시 확인하세요.');

      await finishDesignSave(me!.user.id, group, queued);
    }

    if (scope.current !== startedScope) return;

    rejectedSave.current = null;
    setSaveQueueVersion(value => value + 1);
    latestDoc.current = latest.document;
    setDoc(latest.document);
    setSaved(latest);
    setDirty(false);
    setSelected(null);
    setDesignConflict(null);
    setError('');
    setNotice('서버의 최신 디자인을 불러왔어요.');
  }

  async function save(base?: Saved, recovering = false) {
    if (designConflict && !base && !recovering)
      throw new Error('다른 기기의 디자인과 현재 편집 중 사용할 내용을 선택하세요.');
    const startedScope = scope.current;

    const request = pendingSave.current ?? {
      id: base?.id ?? saved?.id ?? unsavedDesignId.current,
      revision: base?.revision ?? saved?.revision ?? 0,
      document: doc,
    };

    const ownerId = me!.user.id,
      groupId = group;

    const queued = await prepareDesignSave(
      ownerId,
      groupId,
      request,
      base ? (rejectedSave.current ?? undefined) : undefined,
    );
    if (scope.current !== startedScope) return;

    pendingSave.current = request;
    setSaveQueueVersion(value => value + 1);

    let result: Saved;

    try {
      result = await api<Saved>(`/groups/${group}/dashboards/${request.id}`, 'PUT', {
        revision: request.revision,
        document: request.document,
      });
    } catch (error) {
      // Auth/rate-limit errors do not settle an earlier uncertain write.
      if (
        error instanceof ApiClientError &&
        [400, 422].includes(error.status) &&
        scope.current === startedScope &&
        pendingSave.current === request
      ) {
        await finishDesignSave(ownerId, groupId, queued);
        setSaveQueueVersion(value => value + 1);
        pendingSave.current = null;
      }

      if (
        error instanceof ApiClientError &&
        error.status === 409 &&
        scope.current === startedScope
      ) {
        pendingSave.current = null;
        rejectedSave.current = request;

        setDesignConflict({ id: request.id, latest: null });

        try {
          await readDesignConflict(request.id);
        } catch {
          /* Keep a visible retry without losing local edits. */
        }
      }

      throw error;
    }

    if (scope.current !== startedScope) return;

    ++refreshVersion.current;
    pendingSave.current = null;
    rejectedSave.current = null;
    setSaved(result);
    setDesignConflict(null);

    const changed = latestDoc.current !== request.document;

    setDirty(changed);
    setNotice(
      changed
        ? '이전 저장을 확인했어요. 새로 편집한 내용은 한 번 더 저장하세요.'
        : '다이어리를 저장했어요.',
    );

    try {
      await finishDesignSave(ownerId, groupId, queued);
    } catch {
      throw new Error(
        '서버 저장은 확인했지만 기기의 저장 요청 정리에 실패했어요. 저장 요청을 다시 확인해 주세요.',
      );
    } finally {
      if (scope.current === startedScope) setSaveQueueVersion(value => value + 1);
    }
  }

  if (erasingOwner)
    return (
      <AccountErasureGate
        ownerId={erasingOwner}
        onDone={() => {
          setErasingOwner(null);
          setLoading(true);
          void loadMe();
        }}
      />
    );

  if (recoveryToken !== undefined)
    return (
      <RecoveryPanel
        key={recoveryToken}
        token={recoveryToken}
        onClose={() => location.replace(location.pathname + '?login=1')}
      />
    );

  if (loading)
    return (
      <main className="loading">
        speely<span>우리의 기록을 펼치는 중…</span>
      </main>
    );

  if (!me && sessionUnavailable)
    return (
      <main className="loading">
        <strong>speely</strong>
        <span role="alert">서버에 연결하지 못해 로그인 상태를 확인할 수 없어요.</span>
        <span>연결을 확인한 뒤 다시 시도해 주세요.</span>
        <button
          className="secondary"
          onClick={() => {
            setError('');
            setLoading(true);
            void loadMe();
          }}
        >
          연결 다시 시도
        </button>
      </main>
    );

  if (!me)
    return (
      <Auth
        key={verificationToken !== undefined ? 'verify-login' : 'auth'}
        verifyEmail={verificationToken !== undefined}
        onLogin={() => void loadMe()}
      />
    );

  if (verificationToken !== undefined)
    return (
      <main className="loading">
        <EmailVerificationPanel
          key={verificationToken}
          token={verificationToken}
          onClose={clearVerificationToken}
        />
      </main>
    );

  if (ledgerLoading)
    return (
      <main className="loading">
        speely<span>가계부를 불러오고 있어요…</span>
      </main>
    );

  if (loadedLedgerScope !== scope.current)
    return (
      <main className="loading ledger-unavailable">
        <strong>speely</strong>
        <span role="alert">
          가계부를 불러오지 못했어요. 아직 소비 내역과 합계를 확인할 수 없습니다.
        </span>
        <span>연결을 확인한 뒤 다시 시도하거나 다른 가계부를 선택하세요.</span>
        <label>
          가계부 선택
          <select
            aria-label="가계부 선택"
            disabled={busy}
            value={group}
            onChange={e => setGroup(e.target.value)}
          >
            {me.groups.map(g => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        {error && <span>{error}</span>}
        <button
          className="secondary"
          disabled={busy}
          onClick={() => void run(() => refresh(group, 'replace'))}
        >
          {busy ? '다시 불러오는 중…' : '소비 내역 다시 불러오기'}
        </button>
        <button disabled={busy} onClick={() => void run(logout)}>
          로그아웃
        </button>
      </main>
    );

  const nav: [Page, React.ReactNode, string][] = [
    ['dashboard', <LayoutDashboard size={19} />, '나의 다이어리'],
    ['transactions', <CreditCard size={19} />, '소비 내역'],
    ['review', <CheckCheck size={19} />, '분류 확인'],
    ['share', <Users size={19} />, '함께 쓰기'],
    ['chat', <MessageCircle size={19} />, '소비 이야기'],
  ];

  const pending = rows.filter(t => t.classification === 'suggested' && t.ownerId === me.user.id);
  const active = doc.widgets.find(w => w.id === selected);

  return (
    <div className={`app theme-${doc.theme} page-${page}`}>
      <aside className="sidebar" aria-label="가계부 메뉴">
        <a
          className="brand"
          href="#"
          onClick={e => {
            e.preventDefault();
            setPage('dashboard');
          }}
        >
          speely
          <BrandMark />
        </a>
        <div className="workspace-label">OUR LITTLE SPACE</div>
        <label className="group-select">
          <Users size={16} />
          <select
            aria-label="가계부 선택"
            disabled={busy}
            value={group}
            onChange={e => {
              if (!dirty || confirm('저장하지 않은 디자인 변경을 버리고 이동할까요?'))
                setGroup(e.target.value);
            }}
          >
            {me.groups.map(g => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </label>
        <nav>
          {nav.map(([key, icon, label]) => (
            <button
              key={key}
              onClick={() => setPage(key)}
              className={page === key ? 'active' : ''}
              aria-current={page === key ? 'page' : undefined}
            >
              {icon}
              <span>{label}</span>
              {key === 'review' && pending.length > 0 && <b>{pending.length}</b>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <p>
            소비는 가볍게,
            <br />
            일상은 다정하게.
          </p>
          <button onClick={() => setPage('settings')}>
            <Settings size={17} />
            설정
          </button>
          <button disabled={busy} onClick={() => void run(logout)}>
            <LogOut size={17} />
            로그아웃
          </button>
          <div className="user">
            <span>{me.user.name.slice(0, 1)}</span>
            <div>
              {me.user.name}
              <small>나만의 기록 공간</small>
            </div>
          </div>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <span>
            {new Intl.DateTimeFormat('ko-KR', {
              month: 'long',
              day: 'numeric',
              weekday: 'long',
            }).format(new Date())}
          </span>
          <div className="mobile-actions">
            <select
              aria-label="모바일 가계부 선택"
              disabled={busy}
              value={group}
              onChange={e => {
                if (!dirty || confirm('저장하지 않은 변경을 버릴까요?')) setGroup(e.target.value);
              }}
            >
              {me.groups.map(g => (
                <option value={g.id} key={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <button aria-label="설정 열기" onClick={() => setPage('settings')}>
              <Settings size={17} />
            </button>
          </div>
          <span className="pill desktop-status">
            <span className="green-dot" />
            우리만의 가계부
          </span>
        </header>
        {error && (
          <div className="banner error" role="alert">
            {error}
            <button aria-label="오류 닫기" onClick={() => setError('')}>
              <X size={16} />
            </button>
          </div>
        )}
        {refreshFailed && (
          <div className="banner error" role="alert">
            최신 소비 내역을 읽지 못했어요. 표시된 합계가 이전 값일 수 있습니다.
            <button
              disabled={busy}
              onClick={() => void run(() => refresh(group, !saved && !dirty ? 'replace' : 'keep'))}
            >
              소비 내역 다시 불러오기
            </button>
          </div>
        )}
        {notice && (
          <div className="banner success" role="status">
            {notice}
            <button aria-label="알림 닫기" onClick={() => setNotice('')}>
              <X size={16} />
            </button>
          </div>
        )}
        {captureSession.message && (
          <p role="status" className="muted">
            {captureSession.message}
          </p>
        )}
        {captureMessage && (
          <p role="status" className="muted">
            {captureMessage}
          </p>
        )}
        {page === 'dashboard' && (
          <DesignSaveRecovery
            key={`save:${me.user.id}:${group}`}
            ownerId={me.user.id}
            groupId={group}
            busy={busy}
            version={saveQueueVersion}
            onRecover={request => {
              pendingSave.current = request;
              rejectedSave.current = null;
              setDesignConflict(null);
              latestDoc.current = request.document;
              setDoc(request.document);
              setDirty(true);
              setEditing(true);
              setSelected(null);
              void run(() => saveRecovered());
            }}
          />
        )}
        {page === 'dashboard' && (
          <DesignDraftPanel
            key={`${me.user.id}:${group}`}
            ownerId={me.user.id}
            groupId={group}
            busy={busy || !!pendingSave.current}
            editing={editing}
            current={{
              id: saved?.id ?? unsavedDesignId.current,
              revision: saved?.revision ?? 0,
              document: doc,
            }}
            committed={saved}
            onRestore={draft => {
              pendingSave.current = null;
              setSaved(draft);
              setDesignConflict(null);
              setPendingDesign(null);
              update(draft.document);
              setSelected(null);
              setEditing(true);
            }}
          />
        )}
        {(page === 'transactions' || page === 'review') && transactionConflict && (
          <ConflictPanel label="소비 내역 수정 충돌">
            <h2>{transactionConflict.local.merchant} 내역이 다른 기기에서 바뀌었어요</h2>
            <p>
              충돌한 요청의 값을 이 화면에 유지하고 있습니다. 최신 값을 확인한 뒤 선택하세요. 다른
              내역의 편집은 유지됩니다.
            </p>
            <dl>
              {[
                { label: '충돌한 요청', value: transactionConflict.local },
                { label: '서버 최신 내역', value: transactionConflict.latest },
              ].map(
                ({ label, value }) =>
                  value && (
                    <React.Fragment key={label}>
                      <dt>{label}</dt>
                      <dd>
                        {categoryLabel(value, groupCategories)} · 카드:{' '}
                        {members.find(member => member.id === value.payerId)?.name ?? '미확인'} ·
                        소비:{' '}
                        {members.find(member => member.id === value.consumerId)?.name ?? '미확인'}
                      </dd>
                    </React.Fragment>
                  ),
              )}
            </dl>
            {transactionConflict.latest ? (
              <>
                <p>
                  최신 값을 사용하면 이 내역의 현재 입력을 바꿉니다. 요청 값으로 저장하면{' '}
                  {transactionConflict.mode === 'people'
                    ? '카드 소유자와 소비자'
                    : '분류·카드 소유자·소비자'}
                  를 대체합니다.
                  {transactionConflict.latest.refundOf
                    ? ' 연결된 환불은 원 결제의 최신 분류와 사람 정보를 따릅니다.'
                    : ''}
                </p>
                <button
                  disabled={busy}
                  onClick={() => {
                    applyTransaction(transactionConflict.latest!);
                    setTransactionConflict(null);
                    setError('');
                    setNotice('서버의 최신 내역을 불러왔어요.');
                  }}
                >
                  최신 내역 사용
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      saveTransaction(
                        {
                          ...transactionConflict.local,
                          ...(transactionConflict.latest!.refundOf
                            ? {
                                category: transactionConflict.latest!.category,
                                groupCategoryId: transactionConflict.latest!.groupCategoryId,
                                payerId: transactionConflict.latest!.payerId,
                                consumerId: transactionConflict.latest!.consumerId,
                              }
                            : {}),
                          revision: transactionConflict.latest!.revision,
                        },
                        transactionConflict.mode,
                      ),
                    )
                  }
                >
                  요청 값으로 다시 저장
                </button>
              </>
            ) : (
              <>
                <p>최신 내역을 불러오지 못했어요. 연결 후 다시 확인하세요.</p>
                <button
                  disabled={busy}
                  onClick={() => void run(() => readTransactionConflict(transactionConflict))}
                >
                  충돌 내역 다시 확인
                </button>
              </>
            )}
          </ConflictPanel>
        )}
        {page === 'dashboard' && designConflict && (
          <ConflictPanel label="디자인 저장 충돌">
            <h2>다른 기기에서 디자인을 변경했어요</h2>
            <p>현재 편집은 유지됩니다. 최신 디자인을 확인한 뒤 사용할 내용을 선택하세요.</p>
            {designConflict.latest ? (
              <>
                <details>
                  <summary>서버 최신 디자인 미리보기</summary>
                  <h3>{designConflict.latest.document.title}</h3>
                  <p>{themeNames[designConflict.latest.document.theme]}</p>
                  <div className={`diary-grid font-${designConflict.latest.document.font}`}>
                    {designConflict.latest.document.widgets.map(widget => (
                      <article
                        key={widget.id}
                        className={`preview-card ink-${widgetInk(widget.color)} ${widget.width === 'full' ? 'full' : ''}`}
                        style={{
                          backgroundColor: widget.color,
                          transform: `rotate(${widget.rotation}deg)`,
                        }}
                      >
                        <h2>{widget.title}</h2>
                        <WidgetBody widget={widget} rows={rows} groupCategories={groupCategories} />
                      </article>
                    ))}
                  </div>
                </details>
                <p>
                  최신 디자인을 사용하면 현재 편집이 바뀝니다. 현재 편집으로 저장하면 미리본 서버
                  디자인 전체를 대체합니다.
                </p>
                <button
                  disabled={busy || !!pendingSave.current}
                  onClick={() => void run(acceptLatestDesign)}
                >
                  최신 디자인 사용
                </button>
                <button
                  disabled={busy}
                  onClick={() => void run(() => save(designConflict.latest!))}
                >
                  현재 편집으로 다시 저장
                </button>
              </>
            ) : (
              <>
                <p>최신 디자인을 불러오지 못했어요. 연결 후 다시 확인하세요.</p>
                <button
                  disabled={busy}
                  onClick={() => void run(() => readDesignConflict(designConflict.id))}
                >
                  충돌 디자인 다시 확인
                </button>
              </>
            )}
          </ConflictPanel>
        )}
        <div className="page-heading">
          <div>
            <span className="eyebrow">
              {page === 'dashboard' ? 'MY SPENDING DIARY' : 'OUR EVERYDAY RECORDS'}
            </span>
            <h1>
              {page === 'dashboard' ? doc.title : (nav.find(n => n[0] === page)?.[2] ?? '설정')}
            </h1>
            <p>
              {page === 'dashboard'
                ? '취향을 담아 꾸미고, 우리의 일상을 차곡차곡.'
                : page === 'review'
                  ? 'AI가 제안한 분류를 확인하면 다음 기록이 더 편해져요.'
                  : '작은 기록이 모여 우리의 소비를 보여줘요.'}
            </p>
          </div>
          <div className="heading-actions">
            <button
              className="secondary"
              onClick={() => {
                setImportCapture(undefined);
                setImportRetained(true);
                setImportOpen(true);
              }}
            >
              <Plus size={17} />
              소비 가져오기
            </button>
            {page === 'dashboard' && (
              <button
                className="primary"
                disabled={busy}
                onClick={() => (editing ? void run(save) : setEditing(true))}
              >
                {editing ? <Check size={17} /> : <Palette size={17} />}{' '}
                {editing ? (dirty ? '변경 저장' : '저장하기') : '다이어리 꾸미기'}
              </button>
            )}
          </div>
        </div>
        {page === 'dashboard' && pendingDesign && (
          <section className="panel generated-review" aria-label="생성 디자인 검토">
            <h2>생성 결과가 도착했어요</h2>
            <p>
              직접 편집한 화면을 유지하고 있어요. 생성 결과를 적용하면 현재 디자인 전체가 아래
              미리보기로 바뀝니다. 저장은 별도로 해야 해요.
            </p>
            <details>
              <summary>생성 디자인 미리보기</summary>
              <h3>{pendingDesign.title}</h3>
              <p>
                {themeNames[pendingDesign.theme]} ·{' '}
                {pendingDesign.font === 'serif'
                  ? '책처럼'
                  : pendingDesign.font === 'hand'
                    ? '손글씨 느낌'
                    : '단정하게'}
              </p>
              <div className={`diary-grid font-${pendingDesign.font}`}>
                {pendingDesign.widgets.map(widget => (
                  <article
                    key={widget.id}
                    className={`preview-card ink-${widgetInk(widget.color)} ${widget.width === 'full' ? 'full' : ''}`}
                    style={{
                      backgroundColor: widget.color,
                      transform: `rotate(${widget.rotation}deg)`,
                    }}
                  >
                    <h2>{widget.title}</h2>
                    <WidgetBody widget={widget} rows={rows} groupCategories={groupCategories} />
                  </article>
                ))}
              </div>
            </details>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                setPendingDesign(null);
                setNotice('직접 편집한 디자인을 유지했어요.');
              }}
            >
              현재 편집 유지
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                update(pendingDesign);
                setPendingDesign(null);
                setSelected(null);
                setNotice('생성 결과를 적용했어요. 확인하고 저장하세요.');
              }}
            >
              생성 결과로 바꾸기
            </button>
          </section>
        )}
        {page === 'dashboard' && (
          <>
            <form
              className="prompt-bar"
              onSubmit={e => {
                e.preventDefault();
                if (busy || pendingDesign) return;
                const prompt = String(new FormData(e.currentTarget).get('prompt'));

                void run(async () => {
                  const startedScope = scope.current;
                  const base = latestDoc.current;
                  const generated = await generateDesign({
                    group,
                    userId: me.user.id,
                    request: prompt,
                    document: base,
                    members,
                    groupCategories,
                    onProgress: message => {
                      if (scope.current === startedScope) setNotice(message);
                    },
                  }).catch((error: unknown) => {
                    // A run superseded by a group or account switch was cancelled on purpose; it ends quietly.
                    if (scope.current !== startedScope) return undefined;
                    setNotice('');
                    throw error;
                  });

                  if (scope.current !== startedScope || !generated) return;

                  if (latestDoc.current !== base) {
                    setPendingDesign(generated);
                    setNotice(
                      '생성 중 직접 편집한 내용이 있어요. 미리보기를 보고 적용 여부를 선택하세요.',
                    );
                  } else {
                    update(generated);
                    setNotice('디자인을 만들었어요. 확인하고 저장하세요.');
                  }
                });
              }}
            >
              <Sparkles size={20} />
              <input
                name="prompt"
                aria-label="원하는 다이어리 디자인"
                required
                maxLength={designRequestLimit}
                placeholder="“파스텔 다이어리처럼, 소비 달력과 카페 영수증을 넣어줘”"
              />
              <button aria-label="디자인 생성" disabled={busy || !!pendingDesign}>
                <ArrowRight size={19} />
              </button>
            </form>
            <p className="muted design-disclosure">{designDisclosure}</p>
            {editing && (
              <div className="design-toolbar">
                <label>
                  테마
                  <select
                    value={doc.theme}
                    onChange={e => update({ ...doc, theme: e.target.value as Dashboard['theme'] })}
                  >
                    {Object.entries(themeNames).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  글꼴
                  <select
                    value={doc.font}
                    onChange={e => update({ ...doc, font: e.target.value as Dashboard['font'] })}
                  >
                    <option value="sans">단정하게</option>
                    <option value="serif">책처럼</option>
                    <option value="hand">손글씨 느낌</option>
                  </select>
                </label>
                <label>
                  요소 추가
                  <select
                    value=""
                    onChange={e => {
                      const kind = e.target.value as Widget['kind'];
                      if (kind && doc.widgets.length < 24)
                        update({
                          ...doc,
                          widgets: [...doc.widgets, newWidget(kind, '새로운 기록')],
                        });
                    }}
                  >
                    <option value="">선택하세요</option>
                    {(
                      ['total', 'bars', 'calendar', 'receipt', 'gauge', 'note', 'sticker'] as const
                    ).map((key, i) => (
                      <option key={key} value={key}>
                        {['합계', '차트', '달력', '영수증', '예산', '메모', '스티커'][i]}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  onClick={() => {
                    setEditing(false);
                    setSelected(null);
                  }}
                >
                  편집 닫기
                </button>
              </div>
            )}
            <div
              className={`diary-grid font-${doc.font}`}
              onFocus={event => revealFromUnderInspector(event.target)}
            >
              {doc.widgets.map((w, index) => (
                <article
                  key={w.id}
                  className={`widget widget-${w.kind} ink-${widgetInk(w.color)} ${w.width === 'full' ? 'full' : ''} ${selected === w.id ? 'selected' : ''}`}
                  style={{ backgroundColor: w.color, transform: `rotate(${w.rotation}deg)` }}
                  onClick={() => editing && setSelected(w.id)}
                >
                  {editing && (
                    <div className="widget-tools">
                      <button
                        aria-label={`${w.title} 편집`}
                        onClick={e => {
                          e.stopPropagation();
                          setSelected(w.id);
                        }}
                      >
                        <Palette size={15} />
                      </button>
                      <button
                        aria-label={`${w.title} 앞으로 이동`}
                        disabled={index === 0}
                        onClick={e => {
                          e.stopPropagation();
                          const widgets = [...doc.widgets];
                          [widgets[index - 1], widgets[index]] = [
                            widgets[index],
                            widgets[index - 1],
                          ];
                          update({ ...doc, widgets });
                        }}
                      >
                        <ArrowLeft size={15} />
                      </button>
                      <button
                        aria-label={`${w.title} 뒤로 이동`}
                        disabled={index === doc.widgets.length - 1}
                        onClick={e => {
                          e.stopPropagation();
                          const widgets = [...doc.widgets];
                          [widgets[index + 1], widgets[index]] = [
                            widgets[index],
                            widgets[index + 1],
                          ];
                          update({ ...doc, widgets });
                        }}
                      >
                        <ArrowRight size={15} />
                      </button>
                      <button
                        aria-label={`${w.title} 삭제`}
                        disabled={doc.widgets.length === 1}
                        onClick={e => {
                          e.stopPropagation();
                          update({ ...doc, widgets: doc.widgets.filter(x => x.id !== w.id) });
                        }}
                      >
                        <X size={15} />
                      </button>
                    </div>
                  )}
                  <h2>{w.title}</h2>
                  <WidgetBody widget={w} rows={rows} groupCategories={groupCategories} />
                </article>
              ))}
            </div>
            <p className="page-footnote">
              MADE OF SMALL, EVERYDAY MOMENTS <span>✳</span>
            </p>
          </>
        )}
        {(page === 'transactions' || page === 'review') && (
          <section className="panel">
            <div className="panel-heading">
              <h2>
                {page === 'review'
                  ? `확인할 내역 ${pending.length}건`
                  : `모든 소비 ${rows.length}건`}
              </h2>
              {page === 'review' && pending.length > 0 && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      for (const t of pending) await saveTransaction(t, 'confirm');
                      setNotice('분류를 모두 확인했어요.');
                    })
                  }
                >
                  <CheckCheck size={16} />
                  제안대로 모두 확인
                </button>
              )}
            </div>
            <div className="transaction-list">
              {(page === 'review' ? pending : rows).map(t => (
                <div className="transaction" key={t.id}>
                  <span className={`category-icon cat-${t.category}`}>
                    {t.kind === 'refund'
                      ? '↩'
                      : t.category === '카페'
                        ? '☕'
                        : t.category === '식비'
                          ? '◒'
                          : '✦'}
                  </span>
                  <div className="transaction-detail">
                    <strong>{t.merchant}</strong>
                    <small>
                      {t.date} {t.time} · {t.issuer} ·{' '}
                      {t.ownerId === me.user.id
                        ? '나'
                        : (members.find(m => m.id === t.ownerId)?.name ?? '공유 멤버')}{' '}
                      기록 · 카드: {members.find(m => m.id === t.payerId)?.name ?? '미확인'} · 소비:{' '}
                      {members.find(m => m.id === t.consumerId)?.name ?? '미확인'}
                    </small>
                    {t.ownerId === me.user.id && !t.refundOf && (
                      <details
                        onToggle={event => {
                          if (
                            event.currentTarget.open &&
                            window.matchMedia('(max-width:700px)').matches
                          )
                            event.currentTarget.scrollIntoView({ block: 'center' });
                        }}
                      >
                        <summary aria-label={`${t.merchant} 사람 정보 수정`}>
                          사람 정보 수정
                        </summary>
                        <PeopleFields
                          members={members}
                          disabled={busy}
                          prefix={`${t.merchant} `}
                          value={t}
                          onChange={people => editRow(t.id, people)}
                        />
                        {page !== 'review' && (
                          <button
                            className="secondary people-save"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await saveTransaction(t, 'people');
                              })
                            }
                          >
                            사람 정보 저장
                          </button>
                        )}
                      </details>
                    )}
                    {page === 'review' && t.patternSuggestion && (
                      <>
                        <small>
                          비슷한 금액·시간대의 공통 패턴 제안: {t.patternSuggestion.category}.
                          가맹점·구매 품목을 확인한 결과는 아니에요.
                        </small>
                        <button
                          className="text-button"
                          onClick={() =>
                            editRow(t.id, {
                              category: t.patternSuggestion!.category,
                              patternSuggestion: undefined,
                            })
                          }
                        >
                          {t.patternSuggestion.category} 제안 선택
                        </button>
                      </>
                    )}
                  </div>
                  {page === 'review' ? (
                    <CategorySelect
                      label={`${t.merchant} 분류`}
                      groups={groupCategories}
                      category={t.category}
                      groupCategoryId={t.groupCategoryId}
                      disabled={busy || !!t.refundOf}
                      onChange={(category, id) => {
                        if (category) editRow(t.id, { category, groupCategoryId: id });
                      }}
                    />
                  ) : (
                    <span className="category-tag">
                      {categoryLabel(t, groupCategories)}
                      {t.classification === 'suggested' ? ' · 확인 전' : ''}
                    </span>
                  )}
                  <strong className="transaction-amount">
                    {t.kind === 'refund' ? '-' : ''}
                    {won(t.amount)}
                  </strong>
                  {page === 'review' && (
                    <button
                      aria-label={`${t.merchant} 확인`}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await saveTransaction(t, 'confirm');
                        })
                      }
                    >
                      <Check size={18} />
                    </button>
                  )}
                </div>
              ))}
              {(page === 'review' ? pending : rows).length === 0 && (
                <div className="empty-state">
                  <span>✳</span>
                  <h3>{page === 'review' ? '모두 확인했어요' : '아직 비어 있는 첫 페이지'}</h3>
                  <p>
                    {page === 'review'
                      ? '새로운 소비가 도착하면 여기에서 만나요.'
                      : '카드 내역을 가져와 우리의 이야기를 시작해요.'}
                  </p>
                  <button
                    className="secondary"
                    onClick={() => {
                      setImportCapture(undefined);
                      setImportRetained(true);
                      setImportOpen(true);
                    }}
                  >
                    소비 가져오기
                  </button>
                </div>
              )}
            </div>
          </section>
        )}
        {page === 'share' && (
          <Sharing
            key={group}
            group={group}
            me={me}
            onChange={loadMe}
            onError={setError}
            run={run}
            setNotice={setNotice}
          />
        )}
        {page === 'settings' && (
          <section className="panel settings-panel">
            <h2>내 계정</h2>
            <p>{me.user.name}님으로 로그인했어요.</p>
            <button className="secondary" disabled={busy} onClick={() => void run(logout)}>
              <LogOut size={17} />이 계정에서 로그아웃
            </button>
          </section>
        )}
        {page === 'settings' && deviceErasureMessage && <p role="status">{deviceErasureMessage}</p>}
        {page === 'settings' && (
          <AccountDeletionPanel
            ownerId={me.user.id}
            onBusyChange={setBusy}
            onDeleted={() => {
              const owner = me.user.id;
              scope.current = '';
              setCsrf('');
              setMe(null);
              setRows([]);
              setMembers([]);
              setGroup('');
              setPage('dashboard');
              setErasingOwner(owner);
            }}
          />
        )}
        {page === 'settings' && <EmailVerificationPanel key={'email-' + me.user.id} />}
        {page === 'settings' && <PasswordPanel onBusyChange={setBusy} onSessionRefresh={loadMe} />}
        {page === 'settings' && (
          <CapturePanel
            key={me.user.id}
            userId={me.user.id}
            onReview={record => {
              setImportCapture(record);
              setImportRetained(true);
              setImportOpen(true);
            }}
          />
        )}
        {page === 'settings' && (
          <>
            <GroupCategoriesPanel
              key={`categories:${group}`}
              group={group}
              categories={groupCategories}
              onChange={() => refresh()}
            />
            <RulesPanel
              key={group}
              group={group}
              userId={me.user.id}
              groupCategories={groupCategories}
            />
          </>
        )}
        {page === 'settings' && (
          <section className="panel settings-panel">
            <h2>소비 패턴 개선 참여</h2>
            <p>
              확정한 분류의 금액 구간과 시간대 등을 사용해 모호한 소비의 분류를 개선합니다. 이름,
              정확한 거래 시각과 가맹점은 공통 패턴에 포함하지 않아요. 참여하지 않아도 가계부를
              사용할 수 있어요.
            </p>
            <label className="toggle-row">
              <span>선택적으로 참여하기</span>
              <input
                type="checkbox"
                checked={me.consent.enabled}
                onChange={e => {
                  const enabled = e.target.checked;

                  void run(async () => {
                    await api('/consent', 'PUT', { enabled, version: 'patterns-v1' });
                    setMe({ ...me, consent: { ...me.consent, enabled } });
                    setNotice(
                      enabled
                        ? '지금부터 확인하는 분류가 개선에 기여해요.'
                        : '참여를 철회하고 기존 기여 데이터를 삭제했어요.',
                    );
                  });
                }}
              />
            </label>
            <small>다른 사업 활용이나 외부 판매는 이 동의에 포함되지 않습니다.</small>
          </section>
        )}
        {page === 'chat' && (
          <Chat
            key={group}
            group={group}
            canAdd={doc.widgets.length < 24}
            onWidget={w => {
              if (doc.widgets.length >= 24) {
                setError('다이어리에는 요소를 24개까지 담을 수 있어요.');
                return;
              }

              const widget = { ...widgetSchema.parse(w), id: crypto.randomUUID() };
              update({ ...doc, widgets: [...doc.widgets, widget] });
              setPage('dashboard');
              setEditing(true);
              setSelected(widget.id);
              setNotice(
                '질문의 조회 조건을 다이어리에 담았어요. 확인하고 변경 저장을 눌러 주세요.',
              );
            }}
          />
        )}
      </main>
      {editing && active && page === 'dashboard' && (
        <aside ref={inspectorRef} className="inspector" aria-label="위젯 편집">
          <div className="panel-heading">
            <h2>내 취향으로</h2>
            <button
              className="secondary"
              aria-label="꾸민 다이어리 저장"
              disabled={busy || !dirty}
              onClick={() => void run(save)}
            >
              <Check size={16} />
              저장
            </button>
            <button aria-label="요소 편집 닫기" onClick={() => setSelected(null)}>
              <X size={18} />
            </button>
          </div>
          <label>
            제목
            <input
              value={active.title}
              maxLength={60}
              onChange={e => updateWidget(active.id, { title: e.target.value })}
            />
          </label>
          <label>
            색감
            <input
              type="color"
              value={active.color}
              onChange={e => updateWidget(active.id, { color: e.target.value })}
            />
          </label>
          <label>
            크기
            <select
              value={active.width}
              onChange={e => updateWidget(active.id, { width: e.target.value as Widget['width'] })}
            >
              <option value="half">반 칸</option>
              <option value="full">한 칸 가득</option>
            </select>
          </label>
          <label>
            기울기
            <input
              type="range"
              min={-8}
              max={8}
              value={active.rotation}
              onChange={e => updateWidget(active.id, { rotation: Number(e.target.value) })}
            />
          </label>
          {['note', 'sticker'].includes(active.kind) && (
            <label>
              내용
              <textarea
                value={active.content}
                maxLength={500}
                onChange={e => updateWidget(active.id, { content: e.target.value })}
              />
            </label>
          )}
          <label>
            소비 기간
            <select
              value={active.query.period}
              onChange={e =>
                updateWidget(active.id, {
                  query: {
                    ...active.query,
                    period: e.target.value as Widget['query']['period'],
                    ...(e.target.value === 'custom'
                      ? {
                          from: active.query.from ?? seoulDate(new Date()),
                          to: active.query.to ?? seoulDate(new Date()),
                        }
                      : {}),
                  },
                })
              }
            >
              <option value="this-month">이번 달</option>
              <option value="last-month">지난달</option>
              <option value="this-week">이번 주</option>
              <option value="all">전체</option>
              <option value="custom">직접 지정</option>
            </select>
          </label>
          {active.query.period === 'custom' && (
            <>
              <label>
                시작일
                <input
                  type="date"
                  value={active.query.from}
                  max={active.query.to}
                  onChange={e => {
                    if (e.target.value && e.target.value <= active.query.to!)
                      updateWidget(active.id, { query: { ...active.query, from: e.target.value } });
                  }}
                />
              </label>
              <label>
                종료일
                <input
                  type="date"
                  value={active.query.to}
                  min={active.query.from}
                  onChange={e => {
                    if (e.target.value && e.target.value >= active.query.from!)
                      updateWidget(active.id, { query: { ...active.query, to: e.target.value } });
                  }}
                />
              </label>
            </>
          )}
          <label>
            가맹점에 포함된 말
            <input
              maxLength={120}
              value={active.query.merchant ?? ''}
              onChange={e =>
                updateWidget(active.id, {
                  query: { ...active.query, merchant: e.target.value || null },
                })
              }
            />
          </label>
          <label>
            기록한 사람
            <select
              value={active.query.ownerId ?? ''}
              onChange={e =>
                updateWidget(active.id, {
                  query: { ...active.query, ownerId: e.target.value || null },
                })
              }
            >
              <option value="">모두</option>
              {members.map(member => (
                <option key={member.id} value={member.id}>
                  {member.id === me.user.id ? '나' : member.name}
                </option>
              ))}
            </select>
          </label>
          <PeopleFields
            members={members}
            emptyLabel="전체"
            prefix="조회할 "
            value={active.query}
            onChange={people => updateWidget(active.id, { query: { ...active.query, ...people } })}
          />
          <label>
            카테고리
            <CategorySelect
              label="카테고리"
              groups={groupCategories}
              category={active.query.category}
              groupCategoryId={active.query.groupCategoryId}
              allowAll
              onChange={(category, id) =>
                updateWidget(active.id, {
                  query: { ...active.query, category, groupCategoryId: id },
                })
              }
            />
          </label>
          {active.kind === 'gauge' && (
            <label>
              예산
              <input
                type="number"
                min={1}
                max={1000000000}
                value={active.budget ?? 1000000}
                onChange={e => updateWidget(active.id, { budget: Number(e.target.value) })}
              />
            </label>
          )}
        </aside>
      )}
      {(importOpen || importRetained) && (
        <ImportDialog
          key={`${me.user.id}:${group}:${importCapture?.id ?? 'manual-paste'}`}
          open={importOpen}
          groupCategories={groupCategories}
          members={members}
          rows={rows}
          userId={me.user.id}
          initialCapture={importCapture}
          group={group}
          onClose={() => setImportOpen(false)}
          onDone={result => {
            if (result.captureId && isAndroid)
              void capture
                .acknowledge({ ownerId: me.user.id, id: result.captureId })
                .catch(e => setError(e.message));

            setImportCapture(undefined);
            setImportRetained(false);
            setImportOpen(false);
            void refresh().catch(() => {});
            setNotice(
              result.duplicates
                ? `새 소비 ${result.inserted}건을 등록하고 중복 ${result.duplicates}건은 기존 기록에 연결했어요.`
                : '소비를 가져왔어요. 분류 확인함에서 확인하세요.',
            );
          }}
        />
      )}
    </div>
  );
}

const memberLoadFailedMessage = '함께 쓰는 사람을 불러오지 못했어요. 잠시 후 다시 시도하세요.';

function Sharing({
  group,
  me,
  onChange,
  onError,
  run,
  setNotice,
}: {
  group: string;
  me: Me;
  onChange: () => Promise<void>;
  onError: (message: string) => void;
  run: (f: () => Promise<void>) => Promise<void>;
  setNotice: (s: string) => void;
}) {
  const [members, setMembers] = useState<Member[]>([]);
  const [token, setToken] = useState('');

  const [pending, setPending] = useState(false);
  const actionLock = useRef(false);

  async function perform(fn: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setPending(true);

    try {
      await run(fn);
    } finally {
      actionLock.current = false;
      setPending(false);
    }
  }

  useEffect(() => {
    let active = true;

    void apiGet(z.array(memberSchema), `/groups/${group}/members`)
      .then(loadedMembers => {
        if (active) setMembers(loadedMembers);
      })
      .catch((error: unknown) => {
        if (active) onError(error instanceof Error ? error.message : memberLoadFailedMessage);
      });

    return () => {
      active = false;
    };
  }, [group, onError]);

  return (
    <div className="two-panels">
      <section className="panel">
        <h2>함께 쓰는 사람들</h2>
        <p className="muted">이 가계부의 소비 내역을 서로 볼 수 있어요.</p>
        {members.map(m => (
          <div className="member-row" key={m.id}>
            <span className="avatar">{m.name.slice(0, 1)}</span>
            <strong>{m.name}</strong>
            <small>{m.id === me.user.id ? '나' : '함께 기록 중'}</small>
          </div>
        ))}
        <button
          className="primary"
          disabled={pending}
          onClick={() =>
            void perform(async () => {
              const data = await api<{ token: string }>(`/groups/${group}/invites`, 'POST');
              setToken(data.token);
            })
          }
        >
          <Users size={17} />
          초대 코드 만들기
        </button>
        {token && (
          <div className="invite-code">
            <label>
              24시간 동안 한 번 사용할 수 있어요
              <input aria-label="초대 코드" readOnly value={token} />
            </label>
            <button
              onClick={() =>
                void navigator.clipboard
                  .writeText(token)
                  .then(() => setNotice('초대 코드를 복사했어요.'))
              }
            >
              복사
            </button>
            <button
              disabled={pending}
              onClick={() =>
                void perform(async () => {
                  await api(`/groups/${group}/invites/revoke`, 'POST', { token });
                  setToken('');
                  setNotice('초대 코드를 취소했어요. 이미 참여한 멤버는 유지됩니다.');
                })
              }
            >
              초대 코드 취소
            </button>
          </div>
        )}
      </section>
      <section className="panel">
        <h2>초대받은 가계부에 참여</h2>
        <p className="muted">상대방이 보내준 초대 코드를 입력하세요.</p>
        <form
          onSubmit={e => {
            e.preventDefault();
            const token = String(new FormData(e.currentTarget).get('token'));

            void perform(async () => {
              await api('/invites/join', 'POST', { token });
              await onChange();
              setNotice('참여했어요. 왼쪽에서 가계부를 선택하세요.');
            });
          }}
        >
          <label>
            초대 코드
            <input
              name="token"
              required
              minLength={20}
              maxLength={100}
              placeholder="초대 코드를 붙여넣으세요"
            />
          </label>
          <button className="primary" disabled={pending}>
            함께 쓰기 시작
          </button>
        </form>
      </section>
    </div>
  );
}

function Chat({
  group,
  onWidget,
  canAdd,
}: {
  group: string;
  canAdd: boolean;
  onWidget: (w: Widget) => void;
}) {
  const [messages, setMessages] = useState<{ role: string; text: string; widget?: Widget }[]>([]);
  const [busy, setBusy] = useState(false);

  return (
    <section className="panel chat-panel">
      <div className="chat-intro">
        <Sparkles size={30} />
        <h2>우리의 소비, 궁금한 게 있나요?</h2>
        <p>“이번 달 카페에 얼마나 썼어?”처럼 편하게 물어보세요.</p>
        <p className="muted">{chatDisclosure}</p>
      </div>
      <div className="messages" aria-live="polite">
        {messages.map((m, i) => (
          <div className={`message ${m.role}`} key={i}>
            <p>{m.text}</p>
            {m.widget && (
              <button disabled={!canAdd} onClick={() => onWidget(m.widget!)}>
                <Plus size={15} />
                다이어리에 담기
              </button>
            )}
          </div>
        ))}
      </div>
      {!canAdd && (
        <p role="status">다이어리 요소가 24개예요. 기존 요소를 지운 뒤 새 결과를 담을 수 있어요.</p>
      )}
      <form
        className="prompt-bar"
        onSubmit={async e => {
          e.preventDefault();
          if (busy) return;
          const form = e.currentTarget;
          const prompt = String(new FormData(form).get('prompt'));
          setMessages(m => [...m, { role: 'user', text: prompt }]);
          form.reset();
          setBusy(true);

          try {
            const result = await api<{ text: string; widget?: Widget }>(
              `/groups/${group}/chat`,
              'POST',
              { prompt: redactIdentifiers(prompt) },
            );
            setMessages(m => [...m, { role: 'assistant', ...result }]);
          } catch (err) {
            setMessages(m => [...m, { role: 'assistant', text: (err as Error).message }]);
          } finally {
            setBusy(false);
          }
        }}
      >
        <input
          name="prompt"
          required
          maxLength={1200}
          aria-label="소비 질문"
          placeholder="소비에 대해 물어보세요"
        />
        <button disabled={busy} aria-label="질문 보내기">
          <ArrowRight size={18} />
        </button>
      </form>
    </section>
  );
}

export default App;
