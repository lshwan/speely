import {
  Bus,
  Coffee,
  House,
  Plane,
  Shapes,
  ShoppingBag,
  ShoppingBasket,
  Stethoscope,
  Ticket,
  Undo2,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import type { Transaction } from '../../domain/contracts';

const categoryIcons: Readonly<Record<Transaction['category'], LucideIcon>> = Object.freeze({
  식비: UtensilsCrossed,
  카페: Coffee,
  장보기: ShoppingBasket,
  쇼핑: ShoppingBag,
  교통: Bus,
  주거: House,
  의료: Stethoscope,
  문화: Ticket,
  여행: Plane,
  기타: Shapes,
});

/** A transaction's base category as an icon; a refund shows the return arrow, an unconfirmed one a dot. */
export function CategoryIcon({
  transaction,
}: {
  transaction: Pick<Transaction, 'category' | 'kind' | 'classification'>;
}) {
  const Icon = transaction.kind === 'refund' ? Undo2 : categoryIcons[transaction.category];
  const suggested = transaction.classification === 'suggested';

  return (
    <span
      className={`category-icon cat-${transaction.category}${suggested ? ' is-suggested' : ''}`}
      aria-hidden="true"
    >
      <Icon size={19} />
    </span>
  );
}
