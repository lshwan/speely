import { describe, it, expect, vi } from 'vitest';
import {
  checkCaptureSession,
  authorizeCaptureChange,
  isStoppedNoticeOver,
  stoppedCaptureOwner,
} from '../../domain/capture-session';

describe('capture session validity without destructive deletion inference', () => {
  it('accepts the same authenticated account without suspending', async () => {
    const suspend = vi.fn();
    expect(
      await checkCaptureSession({
        ownerId: 'A',
        currentUser: async () => 'A',
        collecting: async () => true,
        suspend,
        active: () => true,
      }),
    ).toBe('valid');
    expect(suspend).not.toHaveBeenCalled();
  });

  it.each([401, 'different'])('suspends the captured owner on %s', async reason => {
    const suspend = vi.fn();

    expect(
      await checkCaptureSession({
        ownerId: 'A',
        currentUser: async () => {
          if (reason === 401) throw { status: 401 };
          return 'B';
        },
        collecting: async () => true,
        suspend,
        active: () => true,
      }),
    ).toBe('suspended');

    expect(suspend).toHaveBeenCalledExactlyOnceWith('A');
  });

  it.each([401, 'different'])(
    'stops nothing and claims no suspension on %s when capture was off',
    async reason => {
      const suspend = vi.fn();

      expect(
        await checkCaptureSession({
          ownerId: 'A',
          currentUser: async () => {
            if (reason === 401) throw Object.assign(new Error('refused'), { status: 401 });
            return 'B';
          },
          collecting: async () => false,
          suspend,
          active: () => true,
        }),
      ).toBe('idle');

      expect(suspend).not.toHaveBeenCalled();
    },
  );

  it.each([0, 403, 429, 500, 504])(
    'preserves native collection on unproven status %s',
    async status => {
      const suspend = vi.fn();

      expect(
        await checkCaptureSession({
          ownerId: 'A',
          currentUser: async () => {
            throw { status };
          },
          collecting: async () => true,
          suspend,
          active: () => true,
        }),
      ).toBe('unavailable');

      expect(suspend).not.toHaveBeenCalled();
    },
  );

  it('ignores an in-flight result after owner change/unmount', async () => {
    let active = true;
    const suspend = vi.fn();

    expect(
      await checkCaptureSession({
        ownerId: 'A',
        currentUser: async () => {
          active = false;
          throw { status: 401 };
        },
        collecting: async () => true,
        suspend,
        active: () => active,
      }),
    ).toBe('stale');

    expect(suspend).not.toHaveBeenCalled();
  });

  it('does not claim suspension when native persistence fails', async () => {
    await expect(
      checkCaptureSession({
        ownerId: 'A',
        currentUser: async () => 'B',
        collecting: async () => true,
        suspend: async () => {
          throw new Error('disk');
        },
        active: () => true,
      }),
    ).rejects.toThrow('disk');
  });
});

describe('capture settings require current authentication', () => {
  it('applies settings only for the authenticated owner', async () => {
    const apply = vi.fn();
    await authorizeCaptureChange({
      ownerId: 'A',
      currentUser: async () => 'A',
      active: () => true,
      apply,
    });
    expect(apply).toHaveBeenCalledOnce();
  });

  it.each([401, 0, 500])(
    'does not change native settings when verification fails (%s)',
    async status => {
      const apply = vi.fn();

      await expect(
        authorizeCaptureChange({
          ownerId: 'A',
          currentUser: async () => {
            throw { status };
          },
          active: () => true,
          apply,
        }),
      ).rejects.toEqual({ status });

      expect(apply).not.toHaveBeenCalled();
    },
  );

  it('rejects a different authenticated owner', async () => {
    const apply = vi.fn();
    await expect(
      authorizeCaptureChange({
        ownerId: 'A',
        currentUser: async () => 'B',
        active: () => true,
        apply,
      }),
    ).rejects.toThrow('로그인 계정');
    expect(apply).not.toHaveBeenCalled();
  });

  it('ignores successful authentication after the settings screen unmounts', async () => {
    let active = true;
    const apply = vi.fn();

    await expect(
      authorizeCaptureChange({
        ownerId: 'A',
        currentUser: async () => {
          active = false;
          return 'A';
        },
        active: () => active,
        apply,
      }),
    ).rejects.toThrow('화면이 바뀌어');

    expect(apply).not.toHaveBeenCalled();
  });
});

describe('which account hears that its collection stopped', () => {
  it('names the owner a check suspended, until a check finds that owner signed in again', () => {
    const stopped = stoppedCaptureOwner(undefined, { ownerId: 'A', result: 'suspended' });
    expect(stopped).toBe('A');
    expect(stoppedCaptureOwner(stopped, { ownerId: 'A', result: 'idle' })).toBe('A');
    expect(stoppedCaptureOwner(stopped, { ownerId: 'A', result: 'valid' })).toBeUndefined();
  });

  it.each(['idle', 'unavailable'] as const)(
    'forgets it once the capture settings name another account (%s)',
    result => {
      expect(stoppedCaptureOwner('A', { ownerId: 'B', result })).toBeUndefined();
    },
  );
});

describe('when a stopped-collection notice is over', () => {
  it('lasts while signed out or signed back in as its owner', () => {
    expect(isStoppedNoticeOver('A', { signedInOwner: undefined, erasingOwner: null })).toBe(false);
    expect(isStoppedNoticeOver('A', { signedInOwner: 'A', erasingOwner: null })).toBe(false);
  });

  it('ends when another account signs in', () => {
    expect(isStoppedNoticeOver('A', { signedInOwner: 'B', erasingOwner: null })).toBe(true);
  });

  it('ends when its account is erased, so a deleted account leaves no notice behind', () => {
    expect(isStoppedNoticeOver('A', { signedInOwner: undefined, erasingOwner: 'A' })).toBe(true);
  });

  it("stays while another account's local data is erased", () => {
    expect(isStoppedNoticeOver('A', { signedInOwner: undefined, erasingOwner: 'B' })).toBe(false);
  });
});
