/** How often a running capture session re-reads the signed-in account. */
export const captureSessionTickMs = 10_000;

// Authentication failure is not proof of deletion. Suspend new collection only;
// preserve encrypted drafts/inbox until ownership or deletion is established.
// `idle`: the capture settings name another account, but nothing was being collected to stop.
export async function checkCaptureSession(options: {
  ownerId: string;
  currentUser: () => Promise<string>;
  collecting: () => Promise<boolean>;
  suspend: (ownerId: string) => Promise<void>;
  active: () => boolean;
}): Promise<'valid' | 'suspended' | 'idle' | 'unavailable' | 'stale'> {
  let valid: boolean;

  try {
    valid = (await options.currentUser()) === options.ownerId;
  } catch (error) {
    if (!options.active()) return 'stale';
    if (!error || typeof error !== 'object' || !('status' in error) || error.status !== 401)
      return 'unavailable';
    valid = false;
  }

  if (!options.active()) return 'stale';
  if (valid) return 'valid';
  const collecting = await options.collecting();
  if (!options.active()) return 'stale';
  if (!collecting) return 'idle';
  await options.suspend(options.ownerId);
  return options.active() ? 'suspended' : 'stale';
}

// Require a fresh authenticated owner before changing collection settings.
export async function authorizeCaptureChange(options: {
  ownerId: string;
  currentUser: () => Promise<string>;
  active: () => boolean;
  apply: () => Promise<void>;
}) {
  const user = await options.currentUser();
  if (!options.active()) throw new Error('화면이 바뀌어 수집 설정을 저장하지 않았어요.');
  if (user !== options.ownerId)
    throw new Error('로그인 계정이 바뀌었어요. 다시 로그인한 뒤 수집 설정을 저장해 주세요.');
  await options.apply();
}
