import type { ReactNode } from 'react';
import { BackStackContext, useBackStackRoot } from './useBackHandler';

export function BackButtonRoot({ children }: { children: ReactNode }) {
  const stack = useBackStackRoot();
  return <BackStackContext value={stack}>{children}</BackStackContext>;
}
