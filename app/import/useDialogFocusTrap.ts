import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';

export type DialogFocusTrap = {
  dialogRef: RefObject<HTMLElement | null>;
  keepTabInDialog: (event: KeyboardEvent<HTMLElement>) => void;
};

const focusableSelector = 'button,input,select,textarea,summary,[tabindex]';

function focusableElements(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(focusableSelector)].filter(
    element =>
      !element.matches(':disabled') && element.tabIndex >= 0 && element.getClientRects().length > 0,
  );
}

function focusedElement(): HTMLElement | SVGElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement || active instanceof SVGElement ? active : null;
}

/**
 * Keeps keyboard focus inside the dialog while it is open and returns it to the opener on close.
 * Attach `dialogRef` to the dialog and call `keepTabInDialog` from its key handler.
 */
export function useDialogFocusTrap(open: boolean): DialogFocusTrap {
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;

    const opener = focusedElement();
    dialogRef.current?.querySelector<HTMLElement>('button')?.focus();

    const containFocus = (event: FocusEvent) => {
      const dialog = dialogRef.current;
      if (!dialog || (event.target instanceof Node && dialog.contains(event.target))) return;

      const [firstFocusable] = focusableElements(dialog);
      (firstFocusable ?? dialog).focus();
    };

    document.addEventListener('focusin', containFocus);
    return () => {
      document.removeEventListener('focusin', containFocus);
      opener?.focus();
    };
  }, [open]);

  function keepTabInDialog(event: KeyboardEvent<HTMLElement>): void {
    if (event.key !== 'Tab') return;

    const focusable = focusableElements(event.currentTarget);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!focusable.length) {
      event.preventDefault();
      event.currentTarget.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  return { dialogRef, keepTabInDialog };
}
