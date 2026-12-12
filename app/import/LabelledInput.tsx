import { useId, type InputHTMLAttributes } from 'react';

type LabelledInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'aria-invalid' | 'aria-describedby'
> & {
  label: string;
  problem: string | undefined;
};

/** A labelled input whose refused reason sits under it, outside the label, as the input's description. */
export function LabelledInput({ label, problem, ...inputProps }: LabelledInputProps) {
  const problemId = useId();
  return (
    <div className="field-cell">
      <label>
        {label}
        <input
          {...inputProps}
          aria-invalid={problem !== undefined || undefined}
          aria-describedby={problem === undefined ? undefined : problemId}
        />
      </label>
      {problem !== undefined && (
        <small id={problemId} className="field-problem">
          {problem}
        </small>
      )}
    </div>
  );
}
