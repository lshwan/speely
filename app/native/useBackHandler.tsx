import { createContext, use, useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import {
  closeInnerLayersFirst,
  createBackStack,
  watchAndroidBackButton,
  type BackStack,
} from './back-button';

const BackStackContext = createContext<BackStack | null>(null);

/** Renders children inside a Back scope, so the handlers they register go on its stack. */
export type ProvideBackScope = (children: ReactNode) => ReactNode;

function backScopeOf(stack: BackStack | null): ProvideBackScope {
  return children => <BackStackContext value={stack}>{children}</BackStackContext>;
}

/** The app's one Back stack, answering Android's Back while the root is mounted. */
export function useBackStackRoot(): ProvideBackScope {
  const [stack] = useState(createBackStack);
  useEffect(() => watchAndroidBackButton(stack), [stack]);
  return backScopeOf(stack);
}

/** While onBack is set, Android's Back calls it before any layer opened earlier. */
export function useBackHandler(onBack: (() => void) | null): void {
  const stack = use(BackStackContext);
  const handleBack = useEffectEvent(() => onBack?.());
  const active = onBack !== null;

  useEffect(() => {
    if (!stack || !active) return;
    return stack.push(() => handleBack());
  }, [stack, active]);
}

/**
 * A layer whose children open layers of their own: Back closes those first, then calls onBack.
 * Returns the scope its children register in, which holds no stack while the layer is closed.
 */
export function useBackLayer(onBack: (() => void) | null): ProvideBackScope {
  const [innerStack] = useState(createBackStack);
  useBackHandler(onBack === null ? null : closeInnerLayersFirst(innerStack, onBack));
  return backScopeOf(onBack === null ? null : innerStack);
}
