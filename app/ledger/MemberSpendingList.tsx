import type { Member } from '../../domain/contracts';
import type { MonthSpendingByMember } from '../../domain/member-spending';
import { wonText } from '../../domain/won';

type SpendingRowProps = {
  initial: string;
  name: string;
  role?: string;
  amountWon: number;
  largestWon: number;
};

function SpendingRow({ initial, name, role, amountWon, largestWon }: SpendingRowProps) {
  const barPercent = largestWon > 0 ? (Math.max(amountWon, 0) / largestWon) * 100 : 0;

  return (
    <>
      <span className="avatar" aria-hidden="true">
        {initial}
      </span>
      <span className="member-name">
        <strong>{name}</strong>
        {role && <small>{role}</small>}
      </span>
      <span className="member-bar" aria-hidden="true">
        <span style={{ width: `${barPercent}%` }} />
      </span>
      <span className="member-amount">{wonText(amountWon)}</span>
    </>
  );
}

/** Who spent how much of this month's total; a list that grows with members scrolls inside its panel. */
export function MemberSpendingList({
  members,
  signedInAccountId,
  spending,
}: {
  members: readonly Member[];
  signedInAccountId: string;
  spending: MonthSpendingByMember;
}) {
  const largestWon = Math.max(
    spending.unassignedWon,
    ...spending.members.map(member => member.amountWon),
  );
  const wonByMember = new Map(spending.members.map(member => [member.memberId, member.amountWon]));

  return (
    <section className="panel member-spending" aria-labelledby="member-spending-heading">
      <div className="member-spending-head">
        <h2 id="member-spending-heading">함께 쓰는 사람들</h2>
        <p className="member-spending-total">
          <span>이번 달 합계</span>
          <strong>{wonText(spending.totalWon)}</strong>
        </p>
      </div>
      <ul className="member-shares" aria-label="이번 달 소비한 사람" tabIndex={0}>
        {members.map(member => (
          <li className="member-row" key={member.id}>
            <SpendingRow
              initial={member.name.slice(0, 1)}
              name={member.name}
              role={member.id === signedInAccountId ? '나' : '함께 기록 중'}
              amountWon={wonByMember.get(member.id) ?? 0}
              largestWon={largestWon}
            />
          </li>
        ))}
        {spending.unassignedWon !== 0 && (
          <li className="member-share-unassigned">
            <SpendingRow
              initial="?"
              name="미확인"
              amountWon={spending.unassignedWon}
              largestWon={largestWon}
            />
          </li>
        )}
      </ul>
    </section>
  );
}
