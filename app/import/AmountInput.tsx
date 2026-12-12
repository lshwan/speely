import { useId, useLayoutEffect, useRef, useState } from 'react';
import { maximumAmountWon } from '../../domain/contracts';
import { readTypedWon, shownTypedWon, type TypedWon } from '../../domain/won-input';

/** The longest amount text a field keeps. */
const amountInputLimit = 32;

type AmountProblem = Extract<TypedWon, { type: 'invalid' }>['problem'];

function amountProblemMessage(problem: AmountProblem, kindFieldLabel: string): string {
  switch (problem) {
    case 'zero':
      return '금액은 1원 이상이어야 해요.';
    case 'negative':
      return `취소·환불은 ${kindFieldLabel}에서 골라 주세요. 금액에는 빼기 기호를 쓰지 않아요.`;
    case 'fraction':
      return '금액은 원 단위 정수로 입력해 주세요.';
    case 'not-a-number':
      return '금액은 12,345 또는 12345처럼 원 단위 숫자로 입력해 주세요.';
    case 'over-limit':
      return `금액은 ${maximumAmountWon.toLocaleString('ko-KR')}원까지 입력할 수 있어요.`;
    default: {
      const unhandled: never = problem;
      return unhandled;
    }
  }
}

function typedAmountWon(typed: string): number | null {
  const read = readTypedWon(typed);
  return read.type === 'amount' ? read.amountWon : null;
}

/**
 * An amount in won, read strictly: never changed while focused, so the caret and selection stay
 * the browser's; grouped by thousands on blur. `onAmount` gets whole won, or null while the text
 * is empty or does not read as an amount.
 */
export function AmountInput({
  label,
  initialTyped,
  amountWon,
  kindFieldLabel,
  name,
  required = false,
  invalid,
  refusedReason,
  showProblem = false,
  placeholder = '0',
  onAmount,
}: {
  label: string;
  initialTyped: string;
  /** The amount the field stands for, when its owner can change it from outside (a restored draft). */
  amountWon?: number | null;
  /** Where the user picks a refund instead, named in the minus-sign message. */
  kindFieldLabel: string;
  name?: string;
  required?: boolean;
  invalid?: boolean;
  /** The form's reason for refusing the amount, shown under the field as its description. */
  refusedReason?: string;
  /** Whether the reading problem is also shown under the field, not only as the field's validity. */
  showProblem?: boolean;
  /** What the empty field shows; a field whose amount could not be read asks for one instead of showing 0. */
  placeholder?: string;
  onAmount?: (amountWon: number | null) => void;
}) {
  const [typed, setTyped] = useState(() => shownTypedWon(initialTyped));
  const inputRef = useRef<HTMLInputElement>(null);
  const problemId = useId();
  const [shownAmountWon, setShownAmountWon] = useState(amountWon);
  if (amountWon !== undefined && amountWon !== shownAmountWon) {
    setShownAmountWon(amountWon);
    if (amountWon !== typedAmountWon(typed)) setTyped(shownTypedWon(String(amountWon ?? '')));
  }
  const read = readTypedWon(typed);
  const problem = read.type === 'invalid' ? amountProblemMessage(read.problem, kindFieldLabel) : '';
  const shownProblem = refusedReason ?? (showProblem && problem ? problem : undefined);

  useLayoutEffect(() => {
    inputRef.current?.setCustomValidity(problem);
  }, [problem]);

  function handleChange(nextTyped: string) {
    setTyped(nextTyped);
    onAmount?.(typedAmountWon(nextTyped));
  }

  return (
    <>
      <label>
        {label}
        <span className="amount-field">
          <input
            name={name}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            required={required}
            maxLength={amountInputLimit}
            placeholder={placeholder}
            value={typed}
            ref={inputRef}
            aria-invalid={invalid || (problem || refusedReason ? true : undefined)}
            aria-describedby={shownProblem === undefined ? undefined : problemId}
            onChange={event => handleChange(event.target.value)}
            onBlur={event => setTyped(shownTypedWon(event.target.value))}
          />
        </span>
      </label>
      {shownProblem !== undefined && (
        <small id={problemId} className="field-problem">
          {shownProblem}
        </small>
      )}
    </>
  );
}
