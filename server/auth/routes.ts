import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { accountNameSchema } from '../../domain/contracts';
import { passwordInput } from '../account/passwords';
import { ApiError } from '../api-errors';
import { categoryConsentVersion } from '../../domain/jev-category';
import { emailMaxLength } from '../../domain/auth-fields';
import { logEvent } from '../telemetry/server-logger';
import type { AuthService } from './service';
import { addressRateLimit } from '../rate-limit-keys';
import { clearSessionCookie, requestSessionHash } from './session-cookie';
import { sessionCookieName, sessionLifetimeMs, type IssuedSession } from './sessions';

const credentialsSchema = z
  .object({
    email: z
      .email()
      .max(emailMaxLength)
      .transform(email => email.toLowerCase()),
    password: passwordInput,
  })
  .strict();

const registrationSchema = credentialsSchema.extend({
  name: accountNameSchema,
  categoryConsent: z.literal(categoryConsentVersion).optional(),
});

const passwordChangeSchema = z
  .object({ currentPassword: passwordInput, newPassword: passwordInput })
  .strict();

type AuthRouteOptions = { auth: AuthService; secureCookies: boolean };

function logSignInRefusal(request: FastifyRequest, error: unknown): void {
  if (error instanceof z.ZodError)
    logEvent(request.log, { event: 'account.sign_in_refused', reason: 'invalid_input' });
  else if (error instanceof ApiError && error.statusCode === 401)
    logEvent(request.log, { event: 'account.sign_in_refused', reason: 'credentials' });
}

export function registerAuthRoutes(
  app: FastifyInstance,
  { auth, secureCookies }: AuthRouteOptions,
): void {
  const cookieOptions = {
    httpOnly: true,
    secure: secureCookies,
    sameSite: 'strict' as const,
    path: '/',
    maxAge: sessionLifetimeMs / 1000,
  };

  const setSessionCookie = (reply: FastifyReply, session: IssuedSession) =>
    reply.setCookie(sessionCookieName, session.token, cookieOptions);

  app.post(
    '/api/auth/register',
    { config: { rateLimit: addressRateLimit(10) } },
    async (request, reply) => {
      const registration = registrationSchema.parse(request.body);
      const signedIn = await auth.register(registration);
      logEvent(request.log, { event: 'account.registered', accountId: signedIn.user.id });
      if (registration.categoryConsent)
        logEvent(request.log, {
          event: 'consent.granted',
          accountId: signedIn.user.id,
          consentVersion: registration.categoryConsent,
        });
      setSessionCookie(reply, signedIn.session);
      return { user: signedIn.user, csrf: signedIn.session.csrf };
    },
  );

  app.post(
    '/api/auth/login',
    { config: { rateLimit: addressRateLimit(10) } },
    async (request, reply) => {
      const attempt = async () => auth.login(credentialsSchema.parse(request.body));
      const signedIn = await attempt().catch((error: unknown) => {
        logSignInRefusal(request, error);
        throw error;
      });
      logEvent(request.log, { event: 'account.signed_in', accountId: signedIn.user.id });
      setSessionCookie(reply, signedIn.session);
      return { user: signedIn.user, csrf: signedIn.session.csrf };
    },
  );

  app.post(
    '/api/auth/password',
    { config: { rateLimit: addressRateLimit(5) } },
    async (request, reply) => {
      const session = await auth.changePassword(
        request.userId,
        requestSessionHash(request),
        passwordChangeSchema.parse(request.body),
      );
      logEvent(request.log, { event: 'account.password_changed', accountId: request.userId });
      setSessionCookie(reply, session);
      return { ok: true, csrf: session.csrf };
    },
  );

  app.post('/api/auth/logout', async (request, reply) => {
    await auth.logout(requestSessionHash(request));
    logEvent(request.log, { event: 'account.signed_out', accountId: request.userId });
    clearSessionCookie(reply);
    return { ok: true };
  });
}
