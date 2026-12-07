import type { KeyboardEvent } from 'react';
import type { AuthMode } from '../../domain/auth-fields';

const modeLabels: Readonly<Record<AuthMode, string>> = { 'sign-in': '로그인', 'sign-up': '가입' };

const modes: ReadonlyArray<AuthMode> = ['sign-in', 'sign-up'];

/** The mode a key moves the selection to, or undefined for a key the tab list leaves alone. */
function modeForKey(key: string, mode: AuthMode): AuthMode | undefined {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowRight':
      return mode === 'sign-in' ? 'sign-up' : 'sign-in';
    case 'Home':
      return 'sign-in';
    case 'End':
      return 'sign-up';
    default:
      return undefined;
  }
}

/** The segmented 로그인/가입 switch: a two-tab list with arrow-key movement, as the ARIA tabs pattern asks. */
export function AuthModeSwitch({
  mode,
  tabIdPrefix,
  panelId,
  disabled,
  onModeChange,
}: {
  mode: AuthMode;
  tabIdPrefix: string;
  panelId: string;
  disabled: boolean;
  onModeChange: (mode: AuthMode) => void;
}) {
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const nextMode = modeForKey(event.key, mode);
    if (nextMode === undefined) return;
    event.preventDefault();
    if (nextMode !== mode) onModeChange(nextMode);
    event.currentTarget.querySelector<HTMLButtonElement>(`#${tabIdPrefix}-${nextMode}`)?.focus();
  }

  return (
    <div className="auth-modes" role="tablist" aria-label="계정" onKeyDown={handleKeyDown}>
      {modes.map(tabMode => (
        <button
          key={tabMode}
          id={`${tabIdPrefix}-${tabMode}`}
          type="button"
          className="auth-mode"
          role="tab"
          aria-selected={tabMode === mode}
          aria-controls={panelId}
          tabIndex={tabMode === mode ? 0 : -1}
          disabled={disabled}
          onClick={() => onModeChange(tabMode)}
        >
          {modeLabels[tabMode]}
        </button>
      ))}
    </div>
  );
}
