import { categoryConsentVersion } from '../../../domain/jev-category';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { sessionCookieName } from '../../../server/auth/sessions';
import { iosAppOrigin } from './ios-suite-server';

/** The password of every synthetic account the iOS suite and its fixtures make. */
export const syntheticAccountPassword = 'test-password-123!';

/**
 * How a case whose subject is not the auth flow starts already signed in: as a new account the harness
 * signs up, or as the account its fixture made.
 */
export type SessionSeedPlan =
  { type: 'new-account'; name: string } | { type: 'fixture-account'; email: string };

/** A session the real sign-up or sign-in API issued, in the server's own cookie lines. */
export type SessionSeed = {
  accountId: string;
  /** `speely_session=<token>`, as the app's requests carry it. */
  cookie: string;
  /** The server's whole Set-Cookie line, attributes included. */
  setCookie: string;
};

/** What SpeelyUITests reads to wait for the seeded session instead of signing up or in by the form. */
export const seededSessionVariable = 'SPEELY_SUITE_SESSION';

const signedInSchema = z.object({ user: z.object({ id: z.string() }) });

async function signInThroughApi(
  origin: string,
  path: '/api/auth/register' | '/api/auth/login',
  credentials: Record<string, string>,
): Promise<SessionSeed> {
  const response = await fetch(`${origin}${path}`, {
    method: 'POST',
    headers: { origin: iosAppOrigin, 'content-type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  if (!response.ok)
    throw new Error(`Seeding the session failed: ${path} answered ${response.status}`);
  const { user } = signedInSchema.parse(await response.json());
  const setCookie = response.headers
    .getSetCookie()
    .find(line => line.startsWith(`${sessionCookieName}=`));
  if (!setCookie) throw new Error(`Seeding the session failed: ${path} set no session cookie`);
  return { accountId: user.id, cookie: setCookie.split(';')[0], setCookie };
}

/** Signs the case's account up or in through the server's public API, with the normal credential check. */
export async function startSeededSession(
  plan: SessionSeedPlan,
  origin: string,
): Promise<SessionSeed> {
  const password = syntheticAccountPassword;
  switch (plan.type) {
    case 'new-account':
      return signInThroughApi(origin, '/api/auth/register', {
        name: plan.name,
        email: `ios-seeded-${randomUUID()}@example.test`,
        password,
        categoryConsent: categoryConsentVersion,
      });
    case 'fixture-account':
      return signInThroughApi(origin, '/api/auth/login', { email: plan.email, password });
    default: {
      const unhandled: never = plan;
      throw new Error(`Unknown session seed ${JSON.stringify(unhandled)}`);
    }
  }
}

export function seededSessionRunnerVariables(
  plan: SessionSeedPlan | undefined,
): Record<string, string> {
  return plan ? { [seededSessionVariable]: 'seeded' } : {};
}

function cookieParts(cookieHeader: string | undefined): string[] {
  return (cookieHeader ?? '')
    .split(';')
    .map(part => part.trim())
    .filter(part => part !== '');
}

function isSessionCookie(part: string): boolean {
  return part.startsWith(`${sessionCookieName}=`);
}

/** Whether the app's request already carries the seeded session from its own cookie store. */
export function presentsSeed(cookieHeader: string | undefined, seed: SessionSeed): boolean {
  return cookieParts(cookieHeader).includes(seed.cookie);
}

/** The app's cookie header with any session of its own replaced by the seeded one. */
export function withSeededCookie(cookieHeader: string | undefined, seed: SessionSeed): string {
  const otherCookies = cookieParts(cookieHeader).filter(part => !isSessionCookie(part));
  return [...otherCookies, seed.cookie].join('; ');
}

/** The response's Set-Cookie lines plus the seed's, unless the server set a session of its own. */
export function withSeededSetCookie(
  setCookies: readonly string[] | undefined,
  seed: SessionSeed,
): string[] {
  const lines = [...(setCookies ?? [])];
  return lines.some(isSessionCookie) ? lines : [...lines, seed.setCookie];
}
