import { Eye, EyeOff } from 'lucide-react';

function switchLabel({ hidden, followsPurchase }: { hidden: boolean; followsPurchase: boolean }) {
  if (followsPurchase) return '원 결제와 함께 숨겨져 있어요';
  return hidden ? '나만 보는 중 · 눌러서 공유' : '나만 보기';
}

/** The recorder's switch for a row only they see; pressed means hidden from the other members. A refund of a hidden purchase follows it and cannot be switched on its own. */
export function VisibilityToggle({
  merchant,
  hidden,
  followsPurchase,
  disabled,
  onToggle,
}: {
  merchant: string;
  hidden: boolean;
  followsPurchase: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const label = switchLabel({ hidden, followsPurchase });

  return (
    <button
      type="button"
      className="secondary visibility-toggle"
      aria-label={`${merchant} ${hidden ? '숨김 해제' : '숨기기'}`}
      aria-pressed={hidden}
      title={label}
      disabled={disabled || followsPurchase}
      onClick={onToggle}
    >
      {hidden ? <EyeOff size={16} /> : <Eye size={16} />}
    </button>
  );
}
