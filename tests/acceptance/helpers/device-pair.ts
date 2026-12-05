import { signIn, signUp, type SyntheticAccount } from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';
import { signUpByApi } from './account-api';
import type { TracedOrigin } from './case-traces';

/** The device a case acts on and a second one, signed in to the same account, where it checks the result. */
export type DevicePair = { actor: Device; observer: Device };

/** Sign the account up in this browser and in to a second one. */
export async function signUpOnTwoBrowsers(
  { onWeb, openWeb }: { onWeb: Device; openWeb: () => Promise<Device> },
  account: SyntheticAccount,
): Promise<DevicePair> {
  await signUp(onWeb, account);
  const observer = await openWeb();
  await signIn(observer, account);
  return { actor: onWeb, observer };
}

/**
 * Register the account without the categorization agreement, as one made before sign-up asked for it, and
 * sign it in to this browser and a second one, so its imports never ask Jev for categories.
 */
export async function neverAgreedOnTwoBrowsers(
  {
    onWeb,
    openWeb,
    origin,
    traces,
  }: { onWeb: Device; openWeb: () => Promise<Device> } & TracedOrigin,
  account: SyntheticAccount,
): Promise<DevicePair> {
  const session = await signUpByApi({ origin, traces }, account, 'never-agreed');
  await session.context.dispose();
  await signIn(onWeb, account);
  const observer = await openWeb();
  await signIn(observer, account);
  return { actor: onWeb, observer };
}

/** Sign the account up on the phone and in to the browser, which observes. */
export async function signUpOnPhone(
  { onPhone, onWeb }: { onPhone: Device; onWeb: Device },
  account: SyntheticAccount,
): Promise<DevicePair> {
  await signUp(onPhone, account);
  await signIn(onWeb, account);
  return { actor: onPhone, observer: onWeb };
}
