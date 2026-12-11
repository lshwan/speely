import { useEffect, useEffectEvent, useId, useRef, type KeyboardEvent } from 'react';
import type { Member } from '../../domain/contracts';
import { useBackHandler } from '../native/useBackHandler';
import { PeopleFields, type People } from './PeopleFields';
import { PersonAvatar } from './PersonAvatar';

/** Who a row names, as the viewer sees them: 나 for the viewer, null when nobody is set. */
export type RowPeople = {
  recorder: string;
  cardHolder: string | null;
  spender: string | null;
};

/** What the viewer may do with a row's people: read them, edit them with the row's own save, or edit them to save with the category. */
export type PeopleAccess = 'read' | 'edit-and-save' | 'edit-with-category';

type PeoplePopoverProps = {
  merchant: string;
  people: RowPeople;
  value: People;
  members: readonly Member[];
  access: PeopleAccess;
  /** A linked refund follows its purchase's people. */
  followsPurchase: boolean;
  open: boolean;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (people: People) => void;
  onSave: () => void;
};

const unsetName = '미확인';

function peopleSummary(people: RowPeople): string {
  return `${people.recorder} 기록 · 카드: ${people.cardHolder ?? unsetName} · 소비: ${people.spender ?? unsetName}`;
}

function Avatars({ people }: { people: RowPeople }) {
  if (people.cardHolder !== null && people.cardHolder === people.spender)
    return <PersonAvatar name={people.cardHolder} />;

  return (
    <>
      <PersonAvatar name={people.cardHolder} />
      <PersonAvatar name={people.spender} />
    </>
  );
}

/** A row's card holder and spender as avatars; pressing them opens who recorded, paid and spent, editable by the recorder. */
export function PeoplePopover({
  merchant,
  people,
  value,
  members,
  access,
  followsPurchase,
  open,
  busy,
  onOpenChange,
  onChange,
  onSave,
}: PeoplePopoverProps) {
  const popoverId = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const editable = access !== 'read';

  const close = useEffectEvent(() => onOpenChange(false));
  useBackHandler(open ? () => onOpenChange(false) : null);

  useEffect(() => {
    if (!open) return;
    sheet.current?.focus({ preventScroll: true });

    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && container.current?.contains(event.target)) return;
      close();
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Escape' || !open) return;
    event.stopPropagation();
    onOpenChange(false);
    trigger.current?.focus();
  }

  return (
    <div className="transaction-people" ref={container} onKeyDown={handleKeyDown}>
      <button
        ref={trigger}
        type="button"
        className="people-button"
        aria-label={`${merchant} 사람 정보${editable ? ' 수정' : ''}`}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => onOpenChange(!open)}
      >
        <Avatars people={people} />
      </button>
      <span className="people-summary">{peopleSummary(people)}</span>
      {open && (
        <div
          ref={sheet}
          id={popoverId}
          className="people-popover"
          role="group"
          aria-label={`${merchant} 사람 정보`}
          tabIndex={-1}
        >
          <p className="people-recorder">
            <PersonAvatar name={people.recorder} />
            {people.recorder} 기록
          </p>
          {editable ? (
            <PeopleFields
              members={members}
              disabled={busy}
              prefix={`${merchant} `}
              value={value}
              onChange={onChange}
            />
          ) : (
            <dl className="people-list">
              <dt>카드 소유자</dt>
              <dd>{people.cardHolder ?? unsetName}</dd>
              <dt>실제 소비자</dt>
              <dd>{people.spender ?? unsetName}</dd>
            </dl>
          )}
          {followsPurchase && <small>원 결제의 사람 정보를 따라요</small>}
          {access === 'edit-and-save' && (
            <button className="secondary people-save" disabled={busy} onClick={onSave}>
              사람 정보 저장
            </button>
          )}
        </div>
      )}
    </div>
  );
}
