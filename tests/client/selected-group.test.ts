import { it, expect, vi, afterEach } from 'vitest';
import {
  selectedGroup,
  rememberSelectedGroup,
  forgetSelectedGroup,
} from '../../app/selected-group';

afterEach(() => vi.unstubAllGlobals());

it('restores only this account’s current memberships and clears only its preference', () => {
  const values = new Map<string, string>();

  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  });

  const groups = [{ id: 'personal' }, { id: 'shared' }];
  rememberSelectedGroup('a', 'shared');
  rememberSelectedGroup('b', 'personal');

  expect(selectedGroup('a', groups, '')).toBe('shared');
  expect(selectedGroup('b', groups, '')).toBe('personal');

  expect(selectedGroup('a', [{ id: 'personal' }], '')).toBe('personal');
  expect(selectedGroup('a', [], '')).toBe('');

  expect(selectedGroup('a', groups, 'personal')).toBe('personal');
  forgetSelectedGroup('a');

  expect(selectedGroup('a', groups, '')).toBe('personal');
  expect(values.get('speely-selected-group:b')).toBe('personal');
});

it('keeps the ledger usable when tab storage is unavailable', () => {
  vi.stubGlobal('sessionStorage', {
    getItem: () => {
      throw Error('denied');
    },
    setItem: () => {
      throw Error('denied');
    },
    removeItem: () => {
      throw Error('denied');
    },
  });

  expect(selectedGroup('a', [{ id: 'personal' }], '')).toBe('personal');
  expect(() => rememberSelectedGroup('a', 'personal')).not.toThrow();
  expect(() => forgetSelectedGroup('a')).not.toThrow();
});
