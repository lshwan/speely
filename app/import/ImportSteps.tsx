/** The views of a source import, in order; each renders alone once the review is stepped. */
export type SourceStep = 'input' | 'review';

const sourceSteps: readonly { step: SourceStep; label: string }[] = [
  { step: 'input', label: '입력' },
  { step: 'review', label: '확인' },
];

/** Where a source import stands: what was given, then what was read. */
export function ImportSteps({ current }: { current: SourceStep }) {
  return (
    <ol className="import-steps" aria-label="가져오기 단계">
      {sourceSteps.map(({ step, label }, index) => (
        <li
          key={step}
          className={step === current ? 'current' : undefined}
          aria-current={step === current ? 'step' : undefined}
        >
          <span aria-hidden="true">{index + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}
