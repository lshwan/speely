import { useId, type InputHTMLAttributes } from 'react';

type AuthFieldProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'aria-invalid' | 'aria-describedby' | 'onInput'
> & {
  label: string;
  error?: string;
  onEdit?: () => void;
};

/** A labelled field whose Korean error sits under it, outside the label, so the field's name stays its label. */
export function AuthField({ label, error, onEdit, ...inputProps }: AuthFieldProps) {
  const errorId = useId();
  return (
    <>
      <label>
        {label}
        <input
          {...inputProps}
          aria-invalid={error !== undefined}
          aria-describedby={error === undefined ? undefined : errorId}
          onInput={onEdit}
        />
      </label>
      {error !== undefined && (
        <p id={errorId} className="field-error">
          {error}
        </p>
      )}
    </>
  );
}
