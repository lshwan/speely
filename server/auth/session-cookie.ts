import type { FastifyReply, FastifyRequest } from 'fastify';
import { sessionCookieName, sessionTokenHash } from './sessions';

/** Hash of the request's session cookie; only valid on routes behind the session hook. */
export function requestSessionHash(request: FastifyRequest): string {
  const token = request.cookies[sessionCookieName];
  if (!token)
    throw new Error('requestSessionHash used on a route without an authenticated session');
  return sessionTokenHash(token);
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(sessionCookieName, { path: '/' });
}
