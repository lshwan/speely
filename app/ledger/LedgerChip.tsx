import { User, Users } from 'lucide-react';

/** The ledger on screen by its own name, marked shared when more than one member writes in it. */
export function LedgerChip({ name, memberCount }: { name: string; memberCount: number }) {
  const isShared = memberCount > 1;
  const SharingIcon = isShared ? Users : User;

  return (
    <span className="pill ledger-chip">
      <SharingIcon size={14} aria-hidden="true" />
      {name}
      {isShared && <b>{memberCount}명</b>}
    </span>
  );
}
