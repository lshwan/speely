import { Eye, EyeOff } from 'lucide-react';

/** The recorder's switch for a row only they see; pressed means hidden from the other members. */
export function VisibilityToggle({
  merchant,
  hidden,
  disabled,
  onToggle,
}: {
  merchant: string;
  hidden: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const label = hidden ? '나만 보는 중 · 눌러서 공유' : '나만 보기';

  return (
    <button
      type="button"
      className="secondary visibility-toggle"
      aria-label={`${merchant} ${hidden ? '숨김 해제' : '숨기기'}`}
      aria-pressed={hidden}
      title={label}
      disabled={disabled}
      onClick={onToggle}
    >
      {hidden ? <EyeOff size={16} /> : <Eye size={16} />}
    </button>
  );
}
