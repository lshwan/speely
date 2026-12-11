import { useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import {
  ChevronDown,
  CircleCheck,
  CircleDashed,
  FlaskConical,
  type LucideIcon,
} from 'lucide-react';
import { useBackHandler } from '../native/useBackHandler';
import {
  cardIssuers,
  issuerSupport,
  type IssuerInputPath,
  type IssuerPathStatus,
} from '../../domain/extraction/issuer-support';

type StatusKind = IssuerPathStatus['status'];

const statusKinds: readonly StatusKind[] = ['real', 'syntheticSample', 'unchecked'];

const statusLabels: Readonly<Record<StatusKind, string>> = {
  real: '실제 자료로 확인',
  syntheticSample: '합성 샘플만 있음',
  unchecked: '확인 전',
};

const statusIcons: Readonly<Record<StatusKind, LucideIcon>> = {
  real: CircleCheck,
  syntheticSample: FlaskConical,
  unchecked: CircleDashed,
};

const pathLabels: Readonly<Record<IssuerInputPath, string>> = {
  sms: '문자',
  notification: '알림',
  file: '파일',
  table: '표',
};

/** Each card issuer's evidence on the input path in use, as counts that open to per-issuer badges. */
export function IssuerStatus({ path }: { path: IssuerInputPath }) {
  const [open, setOpen] = useState(false);
  useBackHandler(open ? () => setOpen(false) : null);
  const statuses = cardIssuers.map(issuer => ({
    issuer,
    kind: issuerSupport[issuer][path].status,
  }));

  function handleKeyDown(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key !== 'Escape' || !open) return;
    // Escape closes only this panel; the import sheet closes on the next one.
    event.stopPropagation();
    setOpen(false);
    event.currentTarget.querySelector('summary')?.focus();
  }

  function handleSummaryClick(event: MouseEvent<HTMLElement>) {
    // The native toggle event lands a task later, after a quick focus move would have read stale state.
    event.preventDefault();
    setOpen(!open);
  }

  function handleBlur(event: FocusEvent<HTMLDetailsElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }

  return (
    <details className="issuer-status" open={open} onKeyDown={handleKeyDown} onBlur={handleBlur}>
      <summary onClick={handleSummaryClick}>
        <span>카드사 확인 · {pathLabels[path]}</span>
        {statusKinds.map(kind => {
          const count = statuses.filter(status => status.kind === kind).length;
          return <StatusCount key={kind} kind={kind} count={count} />;
        })}
        <ChevronDown aria-hidden="true" size={14} className="issuer-status-chevron" />
      </summary>
      <div className="issuer-status-panel" tabIndex={-1}>
        <ul aria-label={`카드사별 확인 상태 · ${pathLabels[path]}`}>
          {statuses.map(({ issuer, kind }) => (
            <li key={issuer} className={kind} aria-label={`${issuer} ${statusLabels[kind]}`}>
              <StatusIcon kind={kind} />
              {issuer}
            </li>
          ))}
        </ul>
        <p className="issuer-status-legend">
          {statusKinds.map(kind => (
            <span key={kind} className={kind}>
              <StatusIcon kind={kind} />
              {statusLabels[kind]}
            </span>
          ))}
        </p>
      </div>
    </details>
  );
}

function StatusCount({ kind, count }: { kind: StatusKind; count: number }) {
  return (
    <span
      role="img"
      className={`issuer-status-count ${kind}`}
      aria-label={`${statusLabels[kind]} ${count}곳`}
    >
      <StatusIcon kind={kind} />
      {count}
    </span>
  );
}

function StatusIcon({ kind }: { kind: StatusKind }) {
  const Icon = statusIcons[kind];
  return <Icon aria-hidden="true" size={14} />;
}
