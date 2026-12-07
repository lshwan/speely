import {
  ChevronRight,
  FileText,
  KeyRound,
  ListFilter,
  LogOut,
  MailCheck,
  MessageSquareText,
  Sparkles,
  Tags,
  UserX,
  type LucideIcon,
} from 'lucide-react';
import { useId, type ReactNode } from 'react';
import type { SettingsSection } from './useSettingsSection';
import { useEmailVerificationOffered } from './useEmailVerificationOffered';

type SettingsRow = { section: SettingsSection; label: string; icon: LucideIcon };

const accountRows: ReadonlyArray<SettingsRow> = [
  { section: 'password', label: '비밀번호 변경', icon: KeyRound },
  { section: 'email', label: '이메일 인증', icon: MailCheck },
];

const ledgerRows: ReadonlyArray<SettingsRow> = [
  { section: 'categories', label: '함께 쓰는 카테고리', icon: Tags },
  { section: 'rules', label: '나의 분류 규칙', icon: ListFilter },
  { section: 'capture', label: '문자·앱 알림 가져오기', icon: MessageSquareText },
];

const privacyRows: ReadonlyArray<SettingsRow> = [
  { section: 'patterns', label: '소비 패턴 개선 참여', icon: Sparkles },
];

const deletionRow: SettingsRow = { section: 'deletion', label: '계정 탈퇴', icon: UserX };

function SettingsRowButton({
  row,
  onOpen,
}: {
  row: SettingsRow;
  onOpen: (section: SettingsSection) => void;
}) {
  const RowIcon = row.icon;

  return (
    <button className="settings-row" onClick={() => onOpen(row.section)}>
      <RowIcon size={18} aria-hidden="true" />
      <span>{row.label}</span>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

function SettingsGroupList({
  title,
  rows,
  onOpen,
  children,
}: {
  title: string;
  rows: ReadonlyArray<SettingsRow>;
  onOpen: (section: SettingsSection) => void;
  children?: ReactNode;
}) {
  const headingId = useId();

  return (
    <section className="settings-group" aria-labelledby={headingId}>
      <h2 id={headingId}>{title}</h2>
      <div className="settings-rows">
        {rows.map(row => (
          <SettingsRowButton key={row.section} row={row} onOpen={onOpen} />
        ))}
        {children}
      </div>
    </section>
  );
}

/** The settings index: grouped rows that each open one sub-screen, with account deletion last. */
export function SettingsIndex({
  userId,
  userName,
  busy,
  privacyPolicyUrl,
  showCapture,
  onOpen,
  onLogout,
}: {
  userId: string;
  userName: string;
  busy: boolean;
  privacyPolicyUrl: string;
  showCapture: boolean;
  onOpen: (section: SettingsSection) => void;
  onLogout: () => void;
}) {
  const emailVerificationOffered = useEmailVerificationOffered(userId);

  return (
    <div className="settings-index">
      <div className="settings-account">
        <p>{userName}님으로 로그인했어요.</p>
        <button className="secondary" disabled={busy} onClick={onLogout}>
          <LogOut size={17} />이 계정에서 로그아웃
        </button>
      </div>
      <SettingsGroupList
        title="계정"
        rows={accountRows.filter(row => row.section !== 'email' || emailVerificationOffered)}
        onOpen={onOpen}
      />
      <SettingsGroupList
        title="가계부"
        rows={ledgerRows.filter(row => row.section !== 'capture' || showCapture)}
        onOpen={onOpen}
      />
      <SettingsGroupList title="개인정보" rows={privacyRows} onOpen={onOpen}>
        <a className="settings-row" href={privacyPolicyUrl}>
          <FileText size={18} aria-hidden="true" />
          <span>개인정보 처리방침</span>
          <ChevronRight size={16} aria-hidden="true" />
        </a>
      </SettingsGroupList>
      <div className="settings-rows settings-danger">
        <SettingsRowButton row={deletionRow} onOpen={onOpen} />
      </div>
    </div>
  );
}
