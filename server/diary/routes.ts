import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import type {Store} from '../store';
import {id} from '../route-params';
import type {AiService} from '../model/ai';
import {dashboardSchema} from '../../domain/contracts';

export function registerDiaryRoutes(app:FastifyInstance,store:Store,ai:AiService):void{
  app.get<{ Params: { groupId: string } }>('/api/groups/:groupId/dashboards', async req => store.dashboards(req.userId, id.parse(req.params.groupId)));

  app.put<{ Params: { groupId: string; dashboardId: string } }>('/api/groups/:groupId/dashboards/:dashboardId', async req => {
    const body = z.object({ revision: z.number().int().nonnegative(), document: z.unknown() }).strict().parse(req.body);
    return store.saveDashboard(req.userId, id.parse(req.params.groupId), id.parse(req.params.dashboardId), body.revision, body.document);
  });

  app.post<{Params:{groupId:string}}>('/api/groups/:groupId/design', async req => {
    const body=z.object({prompt:z.string().trim().min(1).max(1200),document:dashboardSchema}).strict().parse(req.body);
    return ai.design(req.userId,id.parse(req.params.groupId),body.prompt,body.document);
  });

  app.post<{Params:{groupId:string}}>('/api/groups/:groupId/chat', async req => {
    const body=z.object({prompt:z.string().trim().min(1).max(1200)}).strict().parse(req.body);
    return ai.chat(req.userId,id.parse(req.params.groupId),body.prompt);
  });
}
