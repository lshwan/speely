import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {type Store} from '../store';
import {ApiError} from '../api-errors';
import {id} from '../route-params';
import {requestSessionHash} from '../auth/routes';
import {hasLiveSession} from '../auth/sessions';
import type {JevCategories} from '../model/jev-category';
import {duplicateResolutionsSchema} from '../../domain/duplicates';
import {categorySchema,querySchema,transactionInputSchema} from '../../domain/contracts';
import {selectTransactions,summarize} from '../../domain/ledger';

export function registerLedgerRoutes(app:FastifyInstance,store:Store,categories:JevCategories):void{
  app.post('/api/categories/suggest',{config:{rateLimit:{max:30,timeWindow:'1 minute'}}},async req=>categories.classify(req.userId,req.body,()=>hasLiveSession(store.db,{tokenHash:requestSessionHash(req),userId:req.userId})));
  app.get<{ Params: { groupId: string } }>('/api/groups/:groupId/transactions', async req => store.transactions(req.userId, id.parse(req.params.groupId)));
  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/transactions', async req => {
    const body = z.object({ transactions: z.array(transactionInputSchema).min(1).max(100), resolutions:duplicateResolutionsSchema.optional() }).strict().parse(req.body);
    return store.import(req.userId, id.parse(req.params.groupId), body.transactions,body.resolutions??[]);
  });
  app.patch<{ Params: { groupId: string; transactionId: string } }>('/api/groups/:groupId/transactions/:transactionId', async req => {
    const body = z.object({ revision: z.number().int().positive(), category: categorySchema,payerId:z.uuid().nullable().optional(),consumerId:z.uuid().nullable().optional(),groupCategoryId:z.uuid().nullable().optional() }).strict().parse(req.body);
    return store.confirm(req.userId, id.parse(req.params.groupId), id.parse(req.params.transactionId), body.revision, body.category, { ...(body.payerId!==undefined?{payerId:body.payerId}:{}),...(body.consumerId!==undefined?{consumerId:body.consumerId}:{}),...(body.groupCategoryId!==undefined?{groupCategoryId:body.groupCategoryId}:{}) });
  });
  app.put<{Params:{groupId:string;transactionId:string}}>('/api/groups/:groupId/transactions/:transactionId/people',async req=>{
    const body=z.object({revision:z.number().int().positive(),payerId:z.uuid().nullable(),consumerId:z.uuid().nullable()}).strict().parse(req.body);
    return store.updatePeople(req.userId,id.parse(req.params.groupId),id.parse(req.params.transactionId),body.revision,{payerId:body.payerId,consumerId:body.consumerId});
  });
  app.get<{ Params: { groupId: string } }>('/api/groups/:groupId/rules', async req => store.rules(req.userId, id.parse(req.params.groupId)));
  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/rules', async req => store.addRule(req.userId, id.parse(req.params.groupId), req.body));
  app.delete<{Params:{groupId:string;ruleId:string}}>('/api/groups/:groupId/rules/:ruleId',async req=>{
    const groupId=id.parse(req.params.groupId);store.member(req.userId,groupId);
    const result=store.db.prepare('DELETE FROM rules WHERE id=? AND owner_id=? AND group_id=?').run(id.parse(req.params.ruleId),req.userId,groupId);
    if(!result.changes)throw new ApiError(404,'규칙을 찾을 수 없습니다.');
    return {ok:true};
  });
  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/query', async req => {
    const query = querySchema.parse(req.body); const groupId = id.parse(req.params.groupId);
    store.member(req.userId, groupId); if (query.ownerId) store.member(query.ownerId, groupId);
    const rows = selectTransactions(store.transactions(req.userId, groupId), query);
    return { summary: summarize(rows), transactions: rows };
  });
}
