import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../store';
import { id } from '../route-params';
import { ledgerIdSchema, requestAccountId } from '../ids';
import { logEvent } from '../telemetry/server-logger';
import { ApiError } from '../api-errors';
import { jevModel } from '../../domain/jev-model';
import type { AiService } from '../model/ai';
import type { JevClient } from '../model/jev-client';
import { checkDesignRequest, listDashboards, reviewDesignTexts, saveDashboard } from './service';

/** A design asks the guard at most twice: the request, then the generated text. */
const designGuardRequestsPerMinute = 20;

const refusedOutputMessage =
  '만든 디자인의 문구가 다이어리 꾸미기와 맞지 않아요. 요청을 바꿔 다시 시도하세요.';

export function registerDiaryRoutes(
  app: FastifyInstance,
  store: Store,
  services: { ai: AiService; jev: JevClient },
): void {
  const { ai, jev } = services;

  app.get<{ Params: { groupId: string } }>('/api/groups/:groupId/dashboards', async req =>
    listDashboards(store, req.userId, id.parse(req.params.groupId)),
  );

  app.put<{ Params: { groupId: string; dashboardId: string } }>(
    '/api/groups/:groupId/dashboards/:dashboardId',
    async req => {
      const body = z
        .object({ revision: z.number().int().nonnegative(), document: z.unknown() })
        .strict()
        .parse(req.body);
      const ledgerId = id.parse(req.params.groupId);
      const saved = await saveDashboard(
        store,
        {
          accountId: req.userId,
          ledgerId,
          dashboardId: id.parse(req.params.dashboardId),
          revision: body.revision,
        },
        body.document,
      );
      logEvent(req.log, {
        event: 'dashboard.saved',
        accountId: req.userId,
        ledgerId,
        dashboardId: saved.id,
        revision: saved.revision,
      });
      return saved;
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
    async request => {
      const ledgerId = id.parse(request.params.groupId);
      const review = await reviewDesignTexts({
        jev,
        store,
        userId: request.userId,
        groupId: ledgerId,
        input: request.body,
      });
      logEvent(request.log, {
        event: 'design.reviewed',
        accountId: request.userId,
        ledgerId,
        ...review,
      });
      if (review.outcome === 'refused') throw new ApiError(422, refusedOutputMessage);
      return { model: jevModel, allowed: true };
    },
  );

  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/chat', async req => {
    const body = z
      .object({ prompt: z.string().trim().min(1).max(1200) })
      .strict()
      .parse(req.body);
    return ai.chat(requestAccountId(req), ledgerIdSchema.parse(req.params.groupId), body.prompt);
  });
}
