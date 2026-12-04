import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  erasingAccountOwner,
  finishAccountErasure,
  handOffAccountErasure,
  markAccountErasure,
  watchAccountErasureFinished,
  watchAccountErasureHandoff,
} from '../../app/account/erasure-marker';

const ownerId = '6f1c2a4e-1111-4a2b-8c3d-000000000001';

beforeEach(() => {
  const values = new Map<string, string>();

  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, stored: string) => values.set(key, stored),
    removeItem: (key: string) => values.delete(key),
  });

  vi.stubGlobal('window', new EventTarget());
});

afterEach(() => vi.unstubAllGlobals());

it('keeps the erasing account across a reload until erasure finishes', () => {
  expect(erasingAccountOwner()).toBeNull();

  markAccountErasure(ownerId);
  expect(erasingAccountOwner()).toBe(ownerId);

  const finished = vi.fn();
  const stopWatching = watchAccountErasureFinished(finished);
  finishAccountErasure();

  expect(erasingAccountOwner()).toBeNull();
  expect(finished).toHaveBeenCalledOnce();

  stopWatching();
  finishAccountErasure();
  expect(finished).toHaveBeenCalledOnce();
});

it('records the handoff before the open app hears about it', () => {
  const ownersAtEvent: (string | null)[] = [];
  const received = vi.fn((owner: string) => ownersAtEvent.push(erasingAccountOwner() ?? owner));
  const stopWatching = watchAccountErasureHandoff(received);

  handOffAccountErasure(ownerId);

  expect(received).toHaveBeenCalledWith(ownerId);
  expect(ownersAtEvent).toEqual([ownerId]);

  stopWatching();
  handOffAccountErasure(ownerId);
  expect(received).toHaveBeenCalledOnce();
});

it('ignores a handoff event without an account id', () => {
  const received = vi.fn();
  watchAccountErasureHandoff(received);

  window.dispatchEvent(new CustomEvent('speely-account-erasure', { detail: 42 }));
  window.dispatchEvent(new Event('speely-account-erasure'));

  expect(received).not.toHaveBeenCalled();
});
