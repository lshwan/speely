import { useEffect, useId, useRef, type ReactNode } from 'react';

/** The views of a source import, in order; each renders alone. */
export type SourceStep = 'input' | 'columns' | 'rows' | 'approve' | 'review';

/** How the source becomes rows: Jev reads the text, or the user maps it as a table. */
export type SourcePath = 'read' | 'table';

const stepLabels: Readonly<Record<SourceStep, string>> = {
  input: '입력',
  columns: '열',
  rows: '행',
  approve: '점검',
  review: '확인',
};

const pathSteps: Readonly<Record<SourcePath, readonly SourceStep[]>> = {
  read: ['input', 'review'],
  table: ['input', 'columns', 'rows', 'approve', 'review'],
};

/** Where a source import stands: what was given, how it was read, then what was read. */
export function ImportSteps({ current, path }: { current: SourceStep; path: SourcePath }) {
  const steps = pathSteps[path];
  const currentIndex = steps.indexOf(current);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    // The button that changed the step unmounts with it; keep focus in the sheet so Tab and Escape still work.
    if (!document.activeElement || document.activeElement === document.body)
      listRef.current?.focus();
  }, [current, path]);

  return (
    <ol ref={listRef} className="import-steps" aria-label="가져오기 단계" tabIndex={-1}>
      {steps.map((step, index) => (
        <li
          key={step}
          className={stepClass(index, currentIndex)}
          aria-current={step === current ? 'step' : undefined}
        >
          <span aria-hidden="true">{index + 1}</span>
          {stepLabels[step]}
        </li>
      ))}
    </ol>
  );
}

function stepClass(index: number, currentIndex: number): string | undefined {
  if (index === currentIndex) return 'current';
  if (index < currentIndex) return 'done';
  return undefined;
}

/** A step's footer, pinned to the bottom of the sheet: back on the left, the step's primary action filling the rest. */
export function StepActions({ children }: { children: ReactNode }) {
  return <div className="import-actions pinned step-actions">{children}</div>;
}

/** A step's forward action: while it cannot go on it stays focusable and says why. */
export function StepNext({
  label,
  blockedReason,
  onNext,
}: {
  label: string;
  blockedReason: string | null;
  onNext: () => void;
}) {
  const reasonId = useId();

  return (
    <>
      {blockedReason && (
        <p id={reasonId} className="action-reason">
          {blockedReason}
        </p>
      )}
      <button
        className="primary"
        aria-disabled={blockedReason ? true : undefined}
        aria-describedby={blockedReason ? reasonId : undefined}
        onClick={() => {
          if (!blockedReason) onNext();
        }}
      >
        {label}
      </button>
    </>
  );
}
