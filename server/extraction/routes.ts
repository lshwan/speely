import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Store } from '../store';
import type { JevClient } from '../model/jev-client';
import { ApiError } from '../api-errors';
import { hasLiveSession, sessionCookieName, sessionTokenHash } from '../auth/sessions';
import { readExtraction, suggestTableColumns } from './service';

/** A 40-section import sends one request per section in sequence. */
const extractionRequestsPerMinute = 90;

const columnRequestsPerMinute = 30;

/** Re-checks the caller's session between and after Jev requests. */
function liveSessionCheck(store: Store, request: FastifyRequest): () => Promise<boolean> {
  const token = request.cookies[sessionCookieName];
  if (!token) throw new ApiError(401, '로그인이 필요합니다.');
  const tokenHash = sessionTokenHash(token);
  return () => hasLiveSession(store.db, { tokenHash, userId: request.userId });
}

export function registerExtractionRoutes(app: FastifyInstance, store: Store, jev: JevClient): void {
  app.post(
    '/api/extraction/read',
    { config: { rateLimit: { max: extractionRequestsPerMinute, timeWindow: '1 minute' } } },
    async request =>
      readExtraction({
        jev,
        userId: request.userId,
        input: request.body,
        stillAuthorized: liveSessionCheck(store, request),
      }),
  );

  app.post(
    '/api/extraction/columns',
    { config: { rateLimit: { max: columnRequestsPerMinute, timeWindow: '1 minute' } } },
    async request =>
      suggestTableColumns({
        jev,
        userId: request.userId,
        input: request.body,
        stillAuthorized: liveSessionCheck(store, request),
      }),
  );
}
