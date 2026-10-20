import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../store';
import { id } from '../route-params';
import type { AiService } from '../model/ai';
import type { JevClient } from '../model/jev-client';
import { checkDesignRequest, reviewDesignTexts } from './service';

/** A design asks the guard at most twice: the request, then the generated text. */
const designGuardRequestsPerMinute = 20;

export function registerDiaryRoutes(
  app: FastifyInstance,
  store: Store,
  services: { ai: AiService; jev: JevClient },
): void {
  const { ai, jev } = services;

  app.get<{ Params: { groupId: string } }>('/api/groups/:groupId/dashboards', async req =>
    store.dashboards(req.userId, id.parse(req.params.groupId)),
  );

  app.put<{ Params: { groupId: string; dashboardId: string } }>(
    '/api/groups/:groupId/dashboards/:dashboardId',
    async req => {
      const body = z
        .object({ revision: z.number().int().nonnegative(), document: z.unknown() })
        .strict()
        .parse(req.body);
      return store.saveDashboard(
        req.userId,
        id.parse(req.params.groupId),
        id.parse(req.params.dashboardId),
        body.revision,
        body.document,
      );
    },
  );

  app.post<{ Params: { groupId: string } }>(
    '/api/groups/:groupId/design/guard',
    { config: { rateLimit: { max: designGuardRequestsPerMinute, timeWindow: '1 minute' } } },
    async request =>
      checkDesignRequest({
        jev,
        store,
        userId: request.userId,
        groupId: id.parse(request.params.groupId),
        input: request.body,
      }),
  );

  app.post<{ Params: { groupId: string } }>(
    '/api/groups/:groupId/design/review',
    { config: { rateLimit: { max: designGuardRequestsPerMinute, timeWindow: '1 minute' } } },
    async request =>
      reviewDesignTexts({
        jev,
        store,
        userId: request.userId,
        groupId: id.parse(request.params.groupId),
        input: request.body,
      }),
  );

  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/chat', async req => {
    const body = z
      .object({ prompt: z.string().trim().min(1).max(1200) })
      .strict()
      .parse(req.body);
    return ai.chat(req.userId, id.parse(req.params.groupId), body.prompt);
  });
}
