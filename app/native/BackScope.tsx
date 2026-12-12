import type { ReactNode } from 'react';
import type { ProvideBackScope } from './useBackHandler';

/** The children register their Back handlers in the scope a Back hook handed out. */
export function BackScope({
  provide,
  children,
}: {
  provide: ProvideBackScope;
  children: ReactNode;
}): ReactNode {
  return provide(children);
}
