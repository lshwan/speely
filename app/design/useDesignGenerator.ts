import {useCallback} from 'react';
import type {Dashboard} from '../../domain/contracts';
import type {designOnDevice} from '../model/design-client';

type DesignOptions = Parameters<typeof designOnDevice>[0];

/** Diary design AI for the dashboard; the engine and its model load only on first use. */
export function useDesignGenerator(): (options: DesignOptions) => Promise<Dashboard> {
  return useCallback(async (options: DesignOptions) => {
    const client = await import('../model/design-client');
    return client.designOnDevice(options);
  }, []);
}
