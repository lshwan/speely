import { useEffect, useRef, type ReactNode } from 'react';

/** Move to a newly opened conflict once; later server reads must not steal focus. */
export function ConflictPanel({ label, children }: { label: string; children: ReactNode }) {
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    const element = panel.current;
    if (!element) return;

    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, []);

  return (
    <section
      ref={panel}
      tabIndex={-1}
      className="panel generated-review conflict-panel"
      aria-label={label}
    >
      {children}
    </section>
  );
}
