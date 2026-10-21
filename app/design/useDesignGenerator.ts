import { useCallback, useEffect, useRef } from 'react';
import type { Dashboard } from '../../domain/contracts';
import type { designOnDevice } from '../model/design-client';

type DesignOptions = Omit<Parameters<typeof designOnDevice>[0], 'signal'>;

/**
 * Diary design AI for the dashboard; the engine and its model load only on first use.
 * A run is cancelled when `scopeKey` (account and group) changes or the screen unmounts, so it frees the device model.
 */
export function useDesignGenerator(
  scopeKey: string,
): (options: DesignOptions) => Promise<Dashboard> {
  const runs = useRef(new Set<AbortController>());

  useEffect(() => {
    const active = runs.current;

    return () => {
      for (const controller of active) controller.abort();
      active.clear();
    };
  }, [scopeKey]);

  return useCallback(async (options: DesignOptions) => {
    const controller = new AbortController();
    runs.current.add(controller);

    try {
      const client = await import('../model/design-client');
      return await client.designOnDevice({ ...options, signal: controller.signal });
    } finally {
      runs.current.delete(controller);
    }
  }, []);
}
