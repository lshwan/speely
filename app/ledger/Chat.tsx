import { useState } from 'react';
import { ArrowRight, Plus, Sparkles } from 'lucide-react';
import type { Widget } from '../../domain/contracts';
import { chatDisclosure } from '../../domain/jev-chat';
import { failureMessage } from '../../domain/failure-message';
import { useLedgerChat } from './useLedgerChat';
import { useAsyncAction } from '../useAsyncAction';

export function Chat({
  group,
  onWidget,
  canAdd,
}: {
  group: string;
  canAdd: boolean;
  onWidget: (w: Widget) => void;
}) {
  const { ask } = useLedgerChat();
  const [messages, setMessages] = useState<{ role: string; text: string; widget?: Widget }[]>([]);
  const question = useAsyncAction();
  const busy = question.running;

  return (
    <section className="panel chat-panel">
      <div className="chat-intro">
        <Sparkles size={30} />
        <h2>우리의 소비, 궁금한 게 있나요?</h2>
        <p>“이번 달 카페에 얼마나 썼어?”처럼 편하게 물어보세요.</p>
        <p className="muted">{chatDisclosure}</p>
      </div>
      <div className="messages" aria-live="polite">
        {messages.map((m, i) => (
          <div className={`message ${m.role}`} key={i}>
            <p>{m.text}</p>
            {m.widget && (
              <button disabled={!canAdd} onClick={() => onWidget(m.widget!)}>
                <Plus size={15} />
                다이어리에 담기
              </button>
            )}
          </div>
        ))}
      </div>
      {!canAdd && (
        <p role="status">다이어리 요소가 24개예요. 기존 요소를 지운 뒤 새 결과를 담을 수 있어요.</p>
      )}
      <form
        className="prompt-bar"
        onSubmit={async e => {
          e.preventDefault();
          if (busy) return;
          const form = e.currentTarget;
          const prompt = String(new FormData(form).get('prompt'));
          setMessages(m => [...m, { role: 'user', text: prompt }]);
          form.reset();

          await question.run(async () => {
            try {
              const result = await ask(group, prompt);
              setMessages(m => [...m, { role: 'assistant', ...result }]);
            } catch (error) {
              setMessages(m => [...m, { role: 'assistant', text: failureMessage(error) }]);
            }
          });
        }}
      >
        <input
          name="prompt"
          required
          maxLength={1200}
          aria-label="소비 질문"
          placeholder="소비에 대해 물어보세요"
        />
        <button disabled={busy} aria-label="질문 보내기">
          <ArrowRight size={18} />
        </button>
      </form>
    </section>
  );
}
