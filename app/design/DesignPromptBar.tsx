import type { FormEvent } from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
import { designDisclosure, designRequestLimit } from '../../domain/jev-design-guard';

export function DesignPromptBar({
  disabled,
  onGenerate,
}: {
  disabled: boolean;
  onGenerate: (prompt: string) => void;
}) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const prompt = new FormData(event.currentTarget).get('prompt');
    if (typeof prompt !== 'string') return;

    onGenerate(prompt);
  }

  return (
    <>
      <form className="prompt-bar" onSubmit={handleSubmit}>
        <Sparkles size={20} />
        <input
          name="prompt"
          aria-label="원하는 다이어리 디자인"
          required
          maxLength={designRequestLimit}
          placeholder="“파스텔 다이어리처럼, 소비 달력과 카페 영수증을 넣어줘”"
        />
        <button aria-label="디자인 생성" disabled={disabled}>
          <ArrowRight size={19} />
        </button>
      </form>
      <p className="muted design-disclosure">{designDisclosure}</p>
    </>
  );
}
