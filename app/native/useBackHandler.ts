import { createContext, use, useEffect, useEffectEvent, useState } from 'react';
import {
  closeInnerLayersFirst,
  createBackStack,
  watchAndroidBackButton,
  type BackStack,
} from './back-button';

export const BackStackContext = createContext<BackStack | null>(null);

/** The app's one Back stack, answering Android's Back while the root is mounted. */
export function useBackStackRoot(): BackStack {
  const [stack] = useState(createBackStack);
  useEffect(() => watchAndroidBackButton(stack), [stack]);
  return stack;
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
 * Returns the stack the children register in, or none while the layer is closed.
 */
export function useBackLayer(onBack: (() => void) | null): BackStack | null {
  const [innerStack] = useState(createBackStack);
  useBackHandler(onBack === null ? null : closeInnerLayersFirst(innerStack, onBack));
  return onBack === null ? null : innerStack;
}
