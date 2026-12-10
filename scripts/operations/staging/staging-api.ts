import { categoryConsentVersion } from '../../../domain/jev-category';
import { z } from 'zod';
import type { TransactionInput } from '../../../domain/contracts';
import { categoryResponseSchema } from '../../../domain/jev-category';
import { traceIdHeader } from '../../../server/telemetry/request-telemetry';
import type { CategoryAgreement } from '../../../tests/device/helpers/account-screens';
import type { SeededTransaction } from './staging-run';

const requestTimeoutMs = 60000;

// The server's per-minute limits are production's and stay on; a script waits them out, as it
// waits out a load balancer that has not yet seen a restarted server come back.
const sendAttempts = 6;

// One load-balancer health check (infra/edge.tf); the send bound must outlast its healthy threshold.
const loadBalancerResendSeconds = 10;

const retryAfterLimitSeconds = 60;

const sessionCookieName = 'speely_session';

/** A signed-in synthetic account: its session cookie and CSRF token, as a browser would hold them. */
export type StagingSession = {
  readonly origin: string;
  readonly cookie: string;
  readonly csrf: string;
};

const signedInSchema = z.looseObject({ csrf: z.string(), user: z.looseObject({ id: z.string() }) });

// Loose: the previous release's summary lacks fields this checkout's contract requires.
const personalLedgersSchema = z.looseObject({
  groups: z.array(z.looseObject({ id: z.string(), ownerId: z.string() })),
});

const storedTransactionSchema = z.looseObject({
  clientId: z.string(),
  merchant: z.string(),
  amount: z.number(),
});

export class StagingApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** Seconds a 429 asks the caller to wait; undefined when it names no usable wait. */
function retryAfterSeconds(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  if (header === null || header.trim() === '') return undefined;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > retryAfterLimitSeconds)
    return undefined;
  return seconds;
}

/** Why an answer is worth sending the same request again, and how long to wait first. */
type Resend = { readonly reason: string; readonly waitSeconds: number };

function resendAfter(response: Response): Resend | undefined {
  if (response.status === 429) {
    const waitSeconds = retryAfterSeconds(response);
    return waitSeconds === undefined
      ? undefined
      : { reason: `Retry-After ${waitSeconds}`, waitSeconds: waitSeconds + 1 };
  }
  // A 503 the server's handler answered may have done its work: resending it could repeat a write.
  // Without the trace header no handler ran: the load balancer, or Fastify refusing while it closes.
  if (response.status === 503 && !response.headers.has(traceIdHeader))
    return {
      reason: 'no trace: no handler ran',
      waitSeconds: loadBalancerResendSeconds,
    };
  return undefined;
}

async function send(
  origin: string,
  path: string,
  init: { method: 'GET' | 'POST'; body?: unknown; session?: StagingSession },
): Promise<Response> {
  const headers: Record<string, string> = { origin };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (init.session) {
    headers.cookie = init.session.cookie;
    headers['x-csrf-token'] = init.session.csrf;
  }

  for (let attempt = 1; ; attempt++) {
    const response = await fetch(new URL(path, origin), {
      method: init.method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      redirect: 'error',
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    const resend = attempt < sendAttempts ? resendAfter(response) : undefined;
    if (resend) {
      await response.body?.cancel();
      console.warn(
        `${init.method} ${path} answered ${response.status} (${resend.reason}); sending again in ${resend.waitSeconds}s, attempt ${attempt + 1} of ${sendAttempts}`,
      );
      await new Promise(resolve => setTimeout(resolve, resend.waitSeconds * 1000));
      continue;
    }
    if (!response.ok)
      throw new StagingApiError(
        `${init.method} ${path} answered ${response.status} (trace ${response.headers.get(traceIdHeader) ?? 'none'})`,
        response.status,
      );
    return response;
  }
}

/** The session cookie the load balancer passed back; it must keep the server's security attributes. */
function sessionCookie(response: Response): string {
  const setCookie = response.headers
    .getSetCookie()
    .find(cookie => cookie.startsWith(`${sessionCookieName}=`));
  if (!setCookie) throw new StagingApiError('Sign-in set no session cookie.');

  const attributes = setCookie.toLowerCase();
  for (const attribute of ['secure', 'httponly', 'samesite=strict'])
    if (!attributes.includes(`; ${attribute}`))
      throw new StagingApiError(`The session cookie lost its ${attribute} attribute.`);
  return setCookie.split(';')[0];
}

async function signedIn(
  origin: string,
  response: Response,
): Promise<StagingSession & { userId: string }> {
  const body = signedInSchema.parse(await response.json());
  return { origin, cookie: sessionCookie(response), csrf: body.csrf, userId: body.user.id };
}

/** `never-agreed` sends no categorization agreement, which a release older than it refuses. */
export async function signUp(
  origin: string,
  account: { name: string; email: string; password: string },
  categoryAgreement: CategoryAgreement = 'agreed-at-sign-up',
): Promise<StagingSession & { userId: string }> {
  const agreement =
    categoryAgreement === 'agreed-at-sign-up' ? { categoryConsent: categoryConsentVersion } : {};
  return signedIn(
    origin,
    await send(origin, '/api/auth/register', {
      method: 'POST',
      body: { ...account, ...agreement },
    }),
  );
}

export async function signIn(
  origin: string,
  account: { email: string; password: string },
): Promise<StagingSession & { userId: string }> {
  return signedIn(
    origin,
    await send(origin, '/api/auth/login', {
      method: 'POST',
      body: { email: account.email, password: account.password },
    }),
  );
}

/** The account's own ledger, which sign-up creates. */
export async function personalGroupId(session: StagingSession, userId: string): Promise<string> {
  const summary = personalLedgersSchema.parse(
    await (await send(session.origin, '/api/me', { method: 'GET', session })).json(),
  );
  const personal = summary.groups.find(group => group.ownerId === userId);
  if (!personal) throw new StagingApiError('The new account has no personal ledger.');
  return personal.id;
}

export async function saveTransactions(
  session: StagingSession,
  groupId: string,
  transactions: readonly TransactionInput[],
): Promise<void> {
  await send(session.origin, `/api/groups/${groupId}/transactions`, {
    method: 'POST',
    session,
    body: { transactions },
  });
}

export async function listTransactions(
  session: StagingSession,
  groupId: string,
): Promise<SeededTransaction[]> {
  const response = await send(session.origin, `/api/groups/${groupId}/transactions`, {
    method: 'GET',
    session,
  });
  return z
    .array(storedTransactionSchema)
    .parse(await response.json())
    .map(row => ({ clientId: row.clientId, merchant: row.merchant, amountWon: row.amount }));
}

/** What an API path answers the signed-in account, as JSON. */
export async function readJson(session: StagingSession, path: string): Promise<unknown> {
  return (await send(session.origin, path, { method: 'GET', session })).json();
}

/** Asks the real Jev for categories, then reports the kept ones, as the import screen does. */
export async function categorizeMerchants(
  session: StagingSession,
  merchants: readonly string[],
): Promise<void> {
  const batchId = crypto.randomUUID();
  const response = await send(session.origin, '/api/categories/suggest', {
    method: 'POST',
    session,
    body: { merchants, batchId },
  });
  const { categories } = categoryResponseSchema.parse(await response.json());
  await send(session.origin, '/api/categories/feedback', {
    method: 'POST',
    session,
    body: {
      batchId,
      choices: categories.map((suggestion, position) => ({
        position,
        suggested: suggestion.category,
        final: suggestion.category,
      })),
    },
  });
}

/** Asks the server to mail the account its verification link, as the settings panel does. */
export async function requestEmailVerification(
  session: StagingSession,
  password: string,
): Promise<void> {
  await send(session.origin, '/api/account/email-verification/request', {
    method: 'POST',
    session,
    body: { currentPassword: password },
  });
}

/** Opens the mailed verification link's token with the account's session, as the app does. */
export async function confirmEmailVerification(
  session: StagingSession,
  token: string,
): Promise<void> {
  await send(session.origin, '/api/account/email-verification/confirm', {
    method: 'POST',
    session,
    body: { token },
  });
}

/** Asks for a recovery mail to a verified address, signed out, as the sign-in screen does. */
export async function requestPasswordRecovery(origin: string, email: string): Promise<void> {
  await send(origin, '/api/auth/recovery/request', { method: 'POST', body: { email } });
}

export async function confirmPasswordRecovery(
  origin: string,
  { token, newPassword }: { token: string; newPassword: string },
): Promise<void> {
  await send(origin, '/api/auth/recovery/confirm', {
    method: 'POST',
    body: { token, newPassword },
  });
}

/** Deletes the signed-in account; the server records the deletion in its privacy log. */
export async function deleteAccount(
  session: StagingSession,
  password: string,
  successors: Readonly<Record<string, string>> = {},
): Promise<void> {
  await send(session.origin, '/api/account/delete', {
    method: 'POST',
    session,
    body: { currentPassword: password, confirmation: '계정과 데이터 삭제', successors },
  });
}

const deletionImpactSchema = z.object({
  groups: z.array(z.object({ id: z.string(), successors: z.array(z.object({ id: z.string() })) })),
});

/** For each shared ledger the account owns, a remaining member to hand it to, as the deletion screen asks. */
export async function deletionSuccessors(session: StagingSession): Promise<Record<string, string>> {
  const impact = deletionImpactSchema.parse(
    await readJson(session, '/api/account/deletion-impact'),
  );
  return Object.fromEntries(
    impact.groups.flatMap(group =>
      group.successors[0] === undefined ? [] : [[group.id, group.successors[0].id]],
    ),
  );
}
