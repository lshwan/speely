import type { ReactNode } from 'react';
import { BackScope } from './BackScope';
import { useBackStackRoot } from './useBackHandler';

export function BackButtonRoot({ children }: { children: ReactNode }) {
  const provideRootScope = useBackStackRoot();
  return <BackScope provide={provideRootScope}>{children}</BackScope>;
}
