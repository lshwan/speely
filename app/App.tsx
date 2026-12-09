import { EmailVerificationPanel } from './account/EmailVerificationPanel';
import { RecoveryPanel } from './account/RecoveryPanel';
import { Auth } from './account/Auth';
import { BrandMark } from './design/BrandMark';
import { Sharing } from './ledger/Sharing';
import { Chat } from './ledger/Chat';
import { useAccountLinks } from './account/useAccountLinks';
import { useDeviceErasure } from './account/useDeviceErasure';
import { useCaptureSession } from './native/useCaptureSession';
import { AccountDeletionPanel } from './account/AccountDeletionPanel';
import { AccountErasureGate } from './account/AccountErasureGate';
import { useAccountSession, type OfflineResume } from './account/useAccountSession';
import { DesignSaveRecovery } from './design/DesignSaveRecovery';
import { OfflineEntry } from './offline/OfflineEntry';
import { ConflictPanel } from './ledger/ConflictPanel';
import { DesignDraftPanel } from './design/DesignDraftPanel';
import { DesignConflictPanel } from './design/DesignConflictPanel';
import { GeneratedDesignReview } from './design/GeneratedDesignReview';
import { DesignPromptBar } from './design/DesignPromptBar';
import { DesignToolbar } from './design/DesignToolbar';
import { WidgetGrid } from './design/WidgetGrid';
import { WidgetInspector } from './design/WidgetInspector';
import { categoryLabel } from './ledger/CategorySelect';
import { PasswordPanel } from './account/PasswordPanel';
import { GroupCategoriesPanel } from './ledger/GroupCategoriesPanel';
import { MonthTransactionList } from './ledger/MonthTransactionList';
import { ReviewList } from './ledger/ReviewList';
import type { RowActions } from './ledger/SpendDayList';
import { useBulkConfirm } from './ledger/useBulkConfirm';
import { useCaptureReader } from './native/useCaptureReader';
import { useAsyncAction } from './useAsyncAction';
import { failureMessage } from '../domain/failure-message';
import { useLedger, type DesignRefresh } from './ledger/useLedger';
import { usePatternConsent } from './account/usePatternConsent';
import { useCaptureAcknowledgement } from './native/useCaptureAcknowledgement';
import { useCaptureSupported } from './native/useCaptureSupported';
import { SettingsIndex } from './account/SettingsIndex';
import { useEmailVerificationOffered } from './account/useEmailVerificationOffered';
import { SettingsBackHeading } from './account/SettingsBackHeading';
import { useSettingsSection, type SettingsSection } from './account/useSettingsSection';
import { Disclosure } from './design/Disclosure';
import React, {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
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
  Users,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react';
import { widgetSchema, dashboardWidgetLimit } from '../domain/contracts';
import { useCategoryAgreement } from './import/useCategoryAgreement';
import { ImportDialog } from './import/ImportDialog';
import { useImportDialog } from './import/useImportDialog';
import { RulesPanel } from './ledger/RulesPanel';
import { CapturePanel } from './native/CapturePanel';
import { usePrivacyPolicyUrl } from './account/usePrivacyPolicyUrl';
import { useOnlineStatus } from './offline/useOnlineStatus';
import { LedgerChip } from './ledger/LedgerChip';

type Page = 'dashboard' | 'transactions' | 'review' | 'share' | 'chat' | 'settings';

/** What a page puts in the main column: its heading, its body, and the sheet it shows beside it. */
type PageView = { heading: ReactNode; main: ReactNode; aside?: ReactNode };

const pageTitles: Readonly<Record<Page, string>> = Object.freeze({
  dashboard: '나의 다이어리',
  transactions: '소비 내역',
  review: '분류 확인',
  share: '함께 쓰기',
  chat: '소비 이야기',
  settings: '설정',
});

/** The pages whose content a new record changes, so they carry the import action. */
const importPages: ReadonlySet<Page> = new Set(['dashboard', 'transactions', 'review']);

const navPages = ['dashboard', 'transactions', 'review', 'share', 'chat'] as const;

const navIcons: Readonly<Record<(typeof navPages)[number], LucideIcon>> = Object.freeze({
  dashboard: LayoutDashboard,
  transactions: CreditCard,
  review: CheckCheck,
  share: Users,
  chat: MessageCircle,
});

const inspectorClearancePx = 16;

function App() {
  const privacyPolicyUrl = usePrivacyPolicyUrl();
  const online = useOnlineStatus();

  const agreeToCategories = useCategoryAgreement();
  const [page, setPage] = useState<Page>('dashboard');
  const settingsScreen = useSettingsSection();
  const captureSupported = useCaptureSupported();

  const [group, setGroup] = useState('');

  const ledgerAction = useAsyncAction();
  const error = ledgerAction.failure;
  const [notice, setNotice] = useState('');

  const { verificationToken, recoveryToken, clearVerificationToken } = useAccountLinks(
    ledgerAction.fail,
  );
  const inspectorRef = useRef<HTMLElement>(null);

  const importDialog = useImportDialog();
  const [panelBusy, setPanelBusy] = useState(false);
  const busy = ledgerAction.running || panelBusy;

  const session = useAccountSession({
    selectedGroupId: group,
    onConfirmed: ({ pickGroup, resume }) => {
      setGroup(pickGroup);
      resumeAfterOfflineStart(resume);
    },
    onUnreachable: message => ledger.failLoad(message),
    onLeave: () => {
      clearLedgerScreen();
      ledger.clearLoadFailure();
      setNotice('');
      importDialog.end();
      ledgerAction.clear();
    },
  });
  const me = session.account;
  const emailVerificationOffered = useEmailVerificationOffered({
    userId: me?.user.id,
    settingsOpen: page === 'settings',
  });
  const { erasingOwner } = session;

  const deviceErasureMessage = useDeviceErasure(
    me?.user.id,
    !!erasingOwner || session.check !== 'answered',
  );
  const captureSession = useCaptureSession(me?.user.id, erasingOwner);
  const captureMessage = useCaptureReader(
    erasingOwner || !captureSession.verified ? undefined : me?.user.id,
    importDialog.openedByUser,
  );

  const ledger = useLedger({
    ownerId: me?.user.id,
    groupId: group,
    busy,
    setNotice,
    clearFailure: ledgerAction.clear,
    onLiveRefresh: session.remember,
    onAccessLost: () => void session.confirmSession(),
  });
  const {
    rows,
    members,
    groupCategories,
    refreshFailed,
    loadFailure,
    transactionConflict,
    diary,
    editRow,
    saveTransaction,
    setTransactionHidden,
    readTransactionConflict,
  } = ledger;
  const bulkConfirm = useBulkConfirm({
    scope: `${me?.user.id ?? ''}:${group}`,
    busy,
    onCommit: async ids => {
      let saved = false;
      await run(async () => {
        const confirmable = rows.filter(
          row =>
            ids.has(row.id) && row.ownerId === me?.user.id && row.classification === 'suggested',
        );
        for (const row of confirmable) await saveTransaction(row, 'confirm');
        setNotice('분류를 모두 확인했어요.');
        saved = true;
      });
      return saved;
    },
  });
  const choosePatternConsent = usePatternConsent();
  const acknowledgeCapture = useCaptureAcknowledgement();
  const {
    doc,
    dirty,
    saved,
    editing,
    selected,
    pendingDesign,
    conflict: designConflict,
    setEditing,
    setSelected,
    update,
    updateWidget,
  } = diary;

  // Opening the inspector or reordering widgets moves no focus, so no focus event re-checks it.
  useLayoutEffect(() => {
    if (document.activeElement instanceof HTMLElement)
      revealFromUnderInspector(document.activeElement);
  }, [selected, doc.widgets]);

  function resumeAfterOfflineStart(resume: OfflineResume) {
    switch (resume.type) {
      case 'none':
        return;
      case 'resend':
        importDialog.queueResend(resume.queued);
        return;
      case 'notice':
        setNotice(resume.message);
        return;
      default: {
        const unhandled: never = resume;
        return unhandled;
      }
    }
  }

  useEffect(() => {
    if (page === 'dashboard') return;

    // The layout viewport, not the visual one: an iOS keyboard pans the visual viewport down the
    // layout viewport, and a frame cut to the visual height leaves that panned-to area blank.
    const resize = () => {
      const height = `${document.documentElement.clientHeight}px`;

      if (document.documentElement.style.getPropertyValue('--visible-height') !== height)
        document.documentElement.style.setProperty('--visible-height', height);
    };

    resize();
    window.addEventListener('resize', resize);

    return () => window.removeEventListener('resize', resize);
  }, [page]);

  const leaveLedgerView = useEffectEvent(() => {
    window.scrollTo(0, 0);
    importDialog.discard();
  });

  useEffect(() => leaveLedgerView(), [group, me?.user.id]);

  async function run(fn: () => Promise<void>) {
    setNotice('');
    await ledgerAction.run(fn);
  }

  /** A reload's failure is a load failure, so the next successful refresh clears it. */
  async function reloadLedger(design: DesignRefresh) {
    ledger.clearLoadFailure();
    setNotice('');
    await ledgerAction.run(() => ledger.reload(design));
  }

  /** Leaving the review page ends a bulk confirm's undo window, so other pages show it saved. */
  function showPage(next: Page) {
    if (page === 'review' && next !== 'review') void bulkConfirm.commitNow();
    settingsScreen.close();
    setPage(next);
  }

  /** A held bulk confirm is saved before the ledger changes; if it fails, the screen stays to show why. */
  function switchLedger(next: string) {
    if (bulkConfirm.phase !== 'waiting') {
      setGroup(next);
      return;
    }

    void bulkConfirm.commitNow().then(saved => {
      if (saved) setGroup(next);
    });
  }

  function clearLedgerScreen() {
    ledger.clear();
    setGroup('');
    settingsScreen.close();
    setPage('dashboard');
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

  if (erasingOwner)
    return <AccountErasureGate ownerId={erasingOwner} onDone={session.finishErasure} />;

  if (recoveryToken !== undefined)
    return (
      <RecoveryPanel
        key={recoveryToken}
        token={recoveryToken}
        onClose={() => location.replace(location.pathname)}
      />
    );

  if (!me && session.offlineStart && session.check !== 'answered')
    return (
      <OfflineEntry
        key={`${session.offlineStart.ownerId}:${session.offlineStart.groupId}`}
        ownerId={session.offlineStart.ownerId}
        groupId={session.offlineStart.groupId}
        onRetry={() => {
          ledger.clearLoadFailure();
          session.retry();
        }}
      />
    );

  if (session.check === 'checking')
    return (
      <main className="loading">
        speely<span>우리의 기록을 펼치는 중…</span>
      </main>
    );

  if (!me && session.check === 'unreachable')
    return (
      <main className="loading">
        <strong>speely</strong>
        <span role="alert">서버에 연결하지 못해 로그인 상태를 확인할 수 없어요.</span>
        <span>연결을 확인한 뒤 다시 시도해 주세요.</span>
        {session.notice && <span role="status">{session.notice}</span>}
        <button
          className="secondary"
          onClick={() => {
            ledger.clearLoadFailure();
            session.retry();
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
        notice={[session.notice, captureSession.stoppedMessage].filter(Boolean).join(' ')}
        onLogin={() => void session.confirmSession()}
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

  if (ledger.loading)
    return (
      <main className="loading">
        speely<span>가계부를 불러오고 있어요…</span>
      </main>
    );

  if (!ledger.loaded)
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
        {(loadFailure || error) && <span>{loadFailure || error}</span>}
        <button className="secondary" disabled={busy} onClick={() => void reloadLedger('replace')}>
          {busy ? '다시 불러오는 중…' : '소비 내역 다시 불러오기'}
        </button>
        <button
          disabled={busy}
          onClick={() => {
            ledger.clearLoadFailure();
            void run(session.logout);
          }}
        >
          로그아웃
        </button>
      </main>
    );

  const pending = rows.filter(
    t =>
      t.classification === 'suggested' &&
      t.ownerId === me.user.id &&
      !bulkConfirm.heldIds.has(t.id),
  );
  const active = doc.widgets.find(w => w.id === selected);

  const renderPageHeading = (title: string = pageTitles[page], actions?: ReactNode) => (
    <div className="page-heading">
      <h1>{title}</h1>
      {(importPages.has(page) || actions) && (
        <div className="heading-actions">
          {importPages.has(page) && (
            <button className="secondary import-action" onClick={() => importDialog.open()}>
              <Plus size={17} />
              <span>소비 가져오기</span>
            </button>
          )}
          {actions}
        </div>
      )}
    </div>
  );

  const renderDashboard = (): PageView => {
    const scopeNames = { members, groupCategories };

    return {
      heading: renderPageHeading(
        doc.title,
        <button
          className="primary"
          disabled={busy}
          onClick={() => (editing ? void run(diary.save) : setEditing(true))}
        >
          {editing ? <Check size={17} /> : <Palette size={17} />}{' '}
          {editing ? (dirty ? '변경 저장' : '저장하기') : '다이어리 꾸미기'}
        </button>,
      ),
      main: (
        <>
          <DesignSaveRecovery
            key={`save:${me.user.id}:${group}`}
            ownerId={me.user.id}
            groupId={group}
            busy={busy}
            version={diary.queueVersion}
            onRecover={request => {
              diary.recover(request);
              void run(diary.saveRecovered);
            }}
          />
          <DesignDraftPanel
            key={`${me.user.id}:${group}`}
            ownerId={me.user.id}
            groupId={group}
            busy={busy || diary.hasUnconfirmedSave}
            editing={editing}
            current={diary.current}
            committed={saved}
            onRestore={diary.restore}
          />
          {designConflict && (
            <DesignConflictPanel
              conflict={designConflict}
              rows={rows}
              names={scopeNames}
              busy={busy}
              hasUnconfirmedSave={diary.hasUnconfirmedSave}
              onAcceptLatest={() => void run(diary.acceptLatest)}
              onSaveOver={latest => void run(() => diary.saveOver(latest))}
              onRecheck={conflictId => void run(() => diary.readConflict(conflictId))}
            />
          )}
          {pendingDesign && (
            <GeneratedDesignReview
              design={pendingDesign}
              rows={rows}
              names={scopeNames}
              busy={busy}
              onKeepEdits={diary.keepEdits}
              onApply={diary.applyGenerated}
            />
          )}
          <DesignPromptBar
            disabled={busy || !!pendingDesign}
            onGenerate={prompt =>
              void run(() => diary.generate(prompt, { members, groupCategories }))
            }
          />
          {editing && (
            <DesignToolbar
              design={doc}
              onChange={update}
              onClose={() => {
                setEditing(false);
                setSelected(null);
              }}
            />
          )}
          <WidgetGrid
            design={doc}
            rows={rows}
            names={scopeNames}
            editing={editing}
            selectedId={selected}
            onSelect={setSelected}
            onChange={update}
            onFocusWithin={revealFromUnderInspector}
          />
        </>
      ),
      aside: editing && active && (
        <WidgetInspector
          ref={inspectorRef}
          widget={active}
          members={members}
          signedInAccountId={me.user.id}
          groupCategories={groupCategories}
          saveDisabled={busy || !dirty}
          onSave={() => void run(diary.save)}
          onClose={() => setSelected(null)}
          onChange={patch => updateWidget(active.id, patch)}
        />
      ),
    };
  };

  const rowActions: RowActions = {
    onEdit: (transaction, patch) => editRow(transaction.id, patch),
    onSavePeople: transaction => void run(() => saveTransaction(transaction, 'people')),
    onConfirm: transaction => void run(() => saveTransaction(transaction, 'confirm')),
    onToggleHidden: transaction =>
      void run(() => setTransactionHidden(transaction, !transaction.hidden)),
  };

  const renderEmptyList = (title: string, text: string) => (
    <div className="empty-state">
      <span>✳</span>
      <h3>{title}</h3>
      <p>{text}</p>
      <button className="secondary" onClick={() => importDialog.open()}>
        소비 가져오기
      </button>
    </div>
  );

  const renderTransactionList = (view: 'transactions' | 'review'): PageView => {
    const reviewing = view === 'review';
    const listProps = {
      ...rowActions,
      ledgerRows: rows,
      signedInAccountId: me.user.id,
      members,
      groupCategories,
      busy,
      conflictTransactionId: transactionConflict?.local.id ?? null,
    };

    return {
      heading: renderPageHeading(),
      main: (
        <>
          {transactionConflict && (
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
                      ledger.acceptLatestTransaction();
                      ledgerAction.clear();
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
          {reviewing ? (
            <ReviewList
              {...listProps}
              inbox={pending}
              bulkConfirm={bulkConfirm}
              emptyState={renderEmptyList(
                '모두 확인했어요',
                '새로운 소비가 도착하면 여기에서 만나요.',
              )}
            />
          ) : (
            <MonthTransactionList
              {...listProps}
              emptyState={renderEmptyList(
                '아직 비어 있는 첫 페이지',
                '카드 내역을 가져와 우리의 이야기를 시작해요.',
              )}
            />
          )}
        </>
      ),
    };
  };

  const renderSettingsSection = (section: SettingsSection): ReactNode => {
    switch (section) {
      case 'password':
        return (
          <PasswordPanel onBusyChange={setPanelBusy} onSessionRefresh={session.confirmSession} />
        );
      case 'email':
        return <EmailVerificationPanel key={'email-' + me.user.id} />;
      case 'capture':
        return <CapturePanel key={me.user.id} userId={me.user.id} onReview={importDialog.open} />;
      case 'categories':
        return (
          <GroupCategoriesPanel
            key={`categories:${group}`}
            group={group}
            categories={groupCategories}
            onChange={ledger.refresh}
          />
        );
      case 'rules':
        return (
          <RulesPanel
            key={group}
            group={group}
            userId={me.user.id}
            groupCategories={groupCategories}
          />
        );
      case 'patterns':
        return renderPatternConsent();
      case 'deletion':
        return (
          <AccountDeletionPanel
            ownerId={me.user.id}
            onBusyChange={setPanelBusy}
            onDeleted={() => {
              clearLedgerScreen();
              session.handOffToErasure();
            }}
          />
        );
      default: {
        const unhandled: never = section;
        return unhandled;
      }
    }
  };

  const renderPatternConsent = () => (
    <section className="panel settings-panel">
      <h2>소비 패턴 개선 참여</h2>
      <Disclosure line="이름, 정확한 시각과 가맹점은 공통 패턴에 포함하지 않아요">
        <p>
          확정한 분류의 금액 구간과 시간대 등을 사용해 모호한 소비의 분류를 개선합니다. 이름, 정확한
          거래 시각과 가맹점은 공통 패턴에 포함하지 않아요. 참여하지 않아도 가계부를 사용할 수
          있어요.
        </p>
        <p>다른 사업 활용이나 외부 판매는 이 동의에 포함되지 않습니다.</p>
      </Disclosure>
      <label className="toggle-row">
        <span>선택적으로 참여하기</span>
        <input
          type="checkbox"
          checked={me.consent.enabled}
          disabled={busy}
          onChange={e => {
            const enabled = e.target.checked;

            void run(async () => {
              await choosePatternConsent(enabled);
              session.updateAccount(current => ({
                ...current,
                consent: { ...current.consent, enabled },
              }));
              setNotice(
                enabled
                  ? '지금부터 확인하는 분류가 개선에 기여해요.'
                  : '참여를 철회하고 기존 기여 데이터를 삭제했어요.',
              );
            });
          }}
        />
      </label>
    </section>
  );

  const renderSettings = (): PageView => {
    const { section } = settingsScreen;

    if (section !== null)
      return {
        heading: <SettingsBackHeading title={pageTitles.settings} onBack={settingsScreen.close} />,
        main: (
          <div className={`settings-screen settings-${section}`}>
            {renderSettingsSection(section)}
          </div>
        ),
      };

    return {
      heading: renderPageHeading(),
      main: (
        <>
          {deviceErasureMessage && <p role="status">{deviceErasureMessage}</p>}
          <SettingsIndex
            userName={me.user.name}
            busy={busy}
            privacyPolicyUrl={privacyPolicyUrl}
            showCapture={captureSupported}
            showEmailVerification={emailVerificationOffered}
            onOpen={settingsScreen.open}
            onLogout={() => void run(session.logout)}
          />
        </>
      ),
    };
  };

  const renderPage = (): PageView => {
    switch (page) {
      case 'dashboard':
        return renderDashboard();
      case 'transactions':
      case 'review':
        return renderTransactionList(page);
      case 'share':
        return {
          heading: renderPageHeading(),
          main: (
            <Sharing
              key={group}
              group={group}
              me={me}
              rows={rows}
              busy={busy}
              onChange={session.confirmSession}
              onError={ledgerAction.fail}
              run={run}
              setNotice={setNotice}
            />
          ),
        };
      case 'chat':
        return {
          heading: renderPageHeading(),
          main: (
            <Chat
              key={group}
              group={group}
              canAdd={doc.widgets.length < dashboardWidgetLimit}
              onWidget={w => {
                if (doc.widgets.length >= dashboardWidgetLimit) {
                  ledgerAction.fail('다이어리에는 요소를 24개까지 담을 수 있어요.');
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
          ),
        };
      case 'settings':
        return renderSettings();
      default: {
        const unhandled: never = page;
        return unhandled;
      }
    }
  };

  const pageView = renderPage();

  return (
    <div className={`app theme-${doc.theme} page-${page}`}>
      <aside className="sidebar" aria-label="가계부 메뉴">
        <a
          className="brand"
          href="#"
          onClick={e => {
            e.preventDefault();
            showPage('dashboard');
          }}
        >
          speely
          <BrandMark />
        </a>
        <label className="group-select">
          <Users size={16} />
          <select
            aria-label="가계부 선택"
            disabled={busy}
            value={group}
            onChange={e => {
              if (!dirty || confirm('저장하지 않은 디자인 변경을 버리고 이동할까요?'))
                switchLedger(e.target.value);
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
          {navPages.map(key => {
            const NavIcon = navIcons[key];

            return (
              <button
                key={key}
                onClick={() => showPage(key)}
                className={page === key ? 'active' : ''}
                aria-current={page === key ? 'page' : undefined}
              >
                <NavIcon size={19} />
                <span>{pageTitles[key]}</span>
                {key === 'review' && pending.length > 0 && <b>{pending.length}</b>}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <p>
            소비는 가볍게,
            <br />
            일상은 다정하게.
          </p>
          <button onClick={() => showPage('settings')}>
            <Settings size={17} />
            설정
          </button>
          <button disabled={busy} onClick={() => void run(session.logout)}>
            <LogOut size={17} />
            로그아웃
          </button>
          <div className="user">
            <span>{me.user.name.slice(0, 1)}</span>
            {me.user.name}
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
                if (!dirty || confirm('저장하지 않은 변경을 버릴까요?'))
                  switchLedger(e.target.value);
              }}
            >
              {me.groups.map(g => (
                <option value={g.id} key={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <button aria-label="설정 열기" onClick={() => showPage('settings')}>
              <Settings size={17} />
            </button>
          </div>
          <div className="topbar-status">
            <span aria-live="polite">
              {!online && (
                <span className="pill offline-chip">
                  <WifiOff size={14} aria-hidden="true" />
                  오프라인
                </span>
              )}
            </span>
            <LedgerChip
              name={me.groups.find(ledger => ledger.id === group)?.name ?? ''}
              memberCount={members.length}
            />
          </div>
        </header>
        {error && (
          <div className="banner error" role="alert">
            {error}
            <button aria-label="오류 닫기" onClick={ledgerAction.clear}>
              <X size={16} />
            </button>
          </div>
        )}
        {loadFailure && (
          <div className="banner error" role="alert">
            {loadFailure}
            <button aria-label="오류 닫기" onClick={ledger.clearLoadFailure}>
              <X size={16} />
            </button>
          </div>
        )}
        {refreshFailed && (
          <div className="banner error" role="alert">
            최신 소비 내역을 읽지 못했어요. 표시된 합계가 이전 값일 수 있습니다.
            <button
              disabled={busy}
              onClick={() => void reloadLedger(!saved && !dirty ? 'replace' : 'keep')}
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
        {pageView.heading}
        <div className="page-body" key={page}>
          {pageView.main}
        </div>
      </main>
      {pageView.aside}
      {importDialog.mounted && (
        <ImportDialog
          key={`${me.user.id}:${group}:${importDialog.capture?.id ?? 'manual-paste'}`}
          open={importDialog.shown}
          resendQueued={importDialog.resendQueued}
          groupCategories={groupCategories}
          members={members}
          rows={rows}
          userId={me.user.id}
          categoryConsent={
            me.categoriesAgreed
              ? { status: 'agreed' }
              : {
                  status: 'asking',
                  onAgree: async () => {
                    await agreeToCategories();
                    session.updateAccount(current => ({ ...current, categoriesAgreed: true }));
                  },
                }
          }
          initialCapture={importDialog.capture}
          group={group}
          onClose={importDialog.close}
          onDone={result => {
            importDialog.end();
            if (result.captureId)
              void acknowledgeCapture({ ownerId: me.user.id, captureId: result.captureId }).catch(
                (failure: unknown) => ledgerAction.fail(failureMessage(failure)),
              );

            void ledger.refresh().catch(() => {});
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

export default App;
