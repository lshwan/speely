import type { ReactNode } from 'react';
import { ShieldCheck } from 'lucide-react';

/** A required disclosure as one visible line, with its full text one tap away. */
export function Disclosure({ line, children }: { line: string; children: ReactNode }) {
  return (
    <details className="disclosure">
      <summary>
        <ShieldCheck size={15} aria-hidden="true" />
        <span>{line}</span>
      </summary>
      <div className="disclosure-detail">{children}</div>
    </details>
  );
}
