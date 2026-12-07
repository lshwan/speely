import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Plus, Sparkles } from 'lucide-react';
import type { Widget } from '../../domain/contracts';
import { chatDisclosure, chatDisclosureLine } from '../../domain/jev-chat';
import { failureMessage } from '../../domain/failure-message';
import { Disclosure } from '../design/Disclosure';
import { useLedgerChat } from './useLedgerChat';
import { useAsyncAction } from '../useAsyncAction';

type ChatMessage =
  | { id: string; role: 'user'; text: string }
  | { id: string; role: 'assistant'; text: string; widget?: Widget };

/** One question per kind of answer the chat gives: a total, a category split, a list, a calendar. */
const suggestedQuestions = Object.freeze([
  '이번 달 카페에 얼마나 썼어?',
  '지난달 어디에 많이 썼어?',
  '이번 주 무엇을 샀어?',
  '이번 달 언제 많이 썼어?',
]);

function ChatSuggestions({ busy, onAsk }: { busy: boolean; onAsk: (question: string) => void }) {
  return (
    <div className="chat-intro">
      <Sparkles size={30} aria-hidden="true" />
      <h2>우리의 소비, 궁금한 게 있나요?</h2>
      <ul className="chat-suggestions" aria-label="질문 예시">
        {suggestedQuestions.map(question => (
          <li key={question}>
            <button
              type="button"
              className="suggestion-chip"
              disabled={busy}
              onClick={() => onAsk(question)}
            >
              {question}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ChatHistory({
  messages,
  canAdd,
  onWidget,
}: {
  messages: readonly ChatMessage[];
  canAdd: boolean;
  onWidget: (widget: Widget) => void;
}) {
  return messages.map(message => (
    <div className={`message ${message.role}`} key={message.id}>
      <p>{message.text}</p>
      {message.role === 'assistant' && message.widget && (
        <AddToDiaryButton widget={message.widget} canAdd={canAdd} onWidget={onWidget} />
      )}
    </div>
  ));
}

function AddToDiaryButton({
  widget,
  canAdd,
  onWidget,
}: {
  widget: Widget;
  canAdd: boolean;
  onWidget: (widget: Widget) => void;
}) {
  return (
    <button disabled={!canAdd} onClick={() => onWidget(widget)}>
      <Plus size={15} aria-hidden="true" />
      다이어리에 담기
    </button>
  );
}

export function Chat({
  group,
  onWidget,
  canAdd,
}: {
  group: string;
  canAdd: boolean;
  onWidget: (widget: Widget) => void;
}) {
  const { ask } = useLedgerChat();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const question = useAsyncAction();
  const busy = question.running;
  const historyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const history = historyRef.current;
    if (history) history.scrollTop = history.scrollHeight;
  }, [messages.length]);

  async function handleAsk(prompt: string): Promise<void> {
    setMessages(current => [...current, { id: crypto.randomUUID(), role: 'user', text: prompt }]);

    await question.run(async () => {
      try {
        const answer = await ask(group, prompt);
        setMessages(current => [
          ...current,
          { id: crypto.randomUUID(), role: 'assistant', ...answer },
        ]);
      } catch (error) {
        setMessages(current => [
          ...current,
          { id: crypto.randomUUID(), role: 'assistant', text: failureMessage(error) },
        ]);
      }
    });
  }

  return (
    <section className="panel chat-panel" aria-labelledby="chat-heading">
      <h1 id="chat-heading" className="visually-hidden">
        소비 이야기
      </h1>
      <div
        className="messages"
        role="log"
        aria-label="질문과 답"
        aria-live="polite"
        tabIndex={0}
        ref={historyRef}
      >
        {messages.length === 0 ? (
          <ChatSuggestions busy={busy} onAsk={prompt => void handleAsk(prompt)} />
        ) : (
          <ChatHistory messages={messages} canAdd={canAdd} onWidget={onWidget} />
        )}
      </div>
      {!canAdd && (
        <p role="status">다이어리 요소가 24개예요. 기존 요소를 지운 뒤 새 결과를 담을 수 있어요.</p>
      )}
      <form
        className="prompt-bar"
        onSubmit={event => {
          event.preventDefault();
          if (busy) return;
          const form = event.currentTarget;
          const prompt = String(new FormData(form).get('prompt'));
          form.reset();
          void handleAsk(prompt);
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
      <Disclosure line={chatDisclosureLine}>
        <p>{chatDisclosure}</p>
      </Disclosure>
    </section>
  );
}
