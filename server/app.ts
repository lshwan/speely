import {JevCategories} from './model/jev-category';
import {registerEmailVerificationApi,type VerificationMailDelivery} from './account/email-verification-api';
import {registerPasswordRecoveryApi,recoveryRequestPath,recoveryConfirmPath,type RecoveryMailDelivery} from './account/password-recovery-api';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import cors from '@fastify/cors';
import {passwordMatches,passwordInput} from './account/passwords';
import {createAuthService} from './auth/service';
import {registerAuthRoutes,requestSessionHash,clearSessionCookie} from './auth/routes';
import {findActiveSession,hasLiveSession,sessionCookieName,sessionTokenHash} from './auth/sessions';
import {storedPasswordHash} from './auth/credentials';
import { z } from 'zod';
import { ApiError, DuplicateReviewError, Store } from './store';
import {duplicateResolutionsSchema} from '../domain/duplicates';
import { categorySchema, dashboardSchema, querySchema, transactionInputSchema, type AccountSummary } from '../domain/contracts';
import { selectTransactions, summarize } from '../domain/ledger';
import { AiService } from './model/ai';
import {accountDeletionImpact} from './account/account-deletion-impact';
import {deleteAccount} from './account/account-deletion';
import {initializeDeletionReceipts,recordDeletionReceipt,deletionReceiptCompleted,registerDeviceErasureKey} from './account/deletion-receipts';
import type { ServerModel } from './model/model';

const id = z.uuid();
export async function createApp(options: { store?: Store; production?: boolean; origins?: string[]; model?: ServerModel; verificationMail?: VerificationMailDelivery; recoveryMail?: RecoveryMailDelivery; categoryFetch?: typeof fetch } = {}) {
  const store = options.store ?? new Store();
  // An old snapshot may restore withdrawn consent or removed memberships.
  // Keep recovery inspection possible locally, but never serve it in production.
  if (options.production && store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='recovery_quarantine'").get()) {
    if (!options.store) store.close();
    throw new Error('Restored database is quarantined: reconcile post-backup privacy and access changes before production startup.');
  }
  const ai = new AiService(store,options.model);
  const auth = await createAuthService(store);
  const categories = new JevCategories(store,options.categoryFetch);
  initializeDeletionReceipts(store);
  const app = Fastify({ logger: false, bodyLimit: 256 * 1024, trustProxy: false });
  const origins = options.origins ?? ['http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:8787', 'capacitor://localhost', 'https://localhost'];
  await app.register(cookie);
  await app.register(helmet, { contentSecurityPolicy: { directives: {
    upgradeInsecureRequests: options.production ? [] : null,
    defaultSrc: ["'self'"], scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
    styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'],
    connectSrc: ["'self'"], workerSrc: ["'self'", 'blob:'], objectSrc: ["'none'"], frameAncestors: ["'none'"],
  } } });
  await app.register(cors, { origin: origins, credentials: true });
  await app.register(rateLimit, { max: 180, timeWindow: '1 minute' });
  app.decorateRequest('userId', '');
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.headers.origin;
      if (!origin || !origins.includes(origin)) throw new ApiError(403, '허용되지 않은 요청 출처입니다.');
    }
    // The router accepts percent-encoded static path characters. Use its
    // matched API route so aliases receive identical authentication and CSRF.
    // Preserve raw unknown-API handling for the static-file fallback.
    const matchedPath=req.routeOptions.url;
    const path=matchedPath?.startsWith('/api/')?matchedPath:req.url.split('?')[0];
    if (path === '/api/health' || path === '/api/auth/register' || path === '/api/auth/login' || path === '/api/account/deletion-result' || path === recoveryRequestPath || path === recoveryConfirmPath || req.method === 'OPTIONS') return;
    if (!path.startsWith('/api/')) return;
    const token = req.cookies[sessionCookieName];
    if (!token) throw new ApiError(401, '로그인이 필요합니다.');
    const session = findActiveSession(store.db, sessionTokenHash(token));
    if (!session) throw new ApiError(401, '로그인이 만료되었습니다.');
    req.userId = session.userId;
    if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-csrf-token'] !== session.csrf) throw new ApiError(403, '요청을 확인할 수 없습니다.');
  });
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ error: '입력 형식을 확인하세요.', fields: error.issues.map(i => i.path.join('.')) });
    if(error instanceof DuplicateReviewError)return reply.code(409).send({error:error.message,duplicateReviews:error.reviews});
    if (error instanceof ApiError) return reply.code(error.statusCode).send({ error: error.message });
    const status = typeof error === 'object' && error !== null && 'statusCode' in error ? Number(error.statusCode) : 500;
    return reply.code(status >= 400 && status < 500 ? status : 500).send({ error: status === 429 ? '잠시 후 다시 시도하세요.' : '요청을 처리하지 못했습니다.' });
  });
  app.get('/api/health', async () => ({ ok: true }));
  app.post('/api/categories/suggest',{config:{rateLimit:{max:30,timeWindow:'1 minute'}}},async req=>categories.classify(req.userId,req.body,()=>hasLiveSession(store.db,{tokenHash:requestSessionHash(req),userId:req.userId})));
  registerAuthRoutes(app, { auth, secureCookies: options.production ?? false });
  app.get('/api/account/deletion-impact', async req => ({
    ...accountDeletionImpact(store,req.userId),
    groups:store.groups(req.userId).filter(group=>group.ownerId===req.userId).map(group=>({
      id:group.id,name:group.name,successors:store.members(req.userId,String(group.id)).filter(member=>member.id!==req.userId),
    })),
  }));
  const deletionToken=z.string().regex(/^[a-f0-9]{64}$/);
  app.post('/api/account/device-erasure-key',{config:{rateLimit:{max:20,timeWindow:'1 minute'}}},async req=>{
    const {ownerId,receiptToken}=z.object({ownerId:id,receiptToken:deletionToken}).strict().parse(req.body);
    if(ownerId!==req.userId)throw new ApiError(409,'로그인 계정이 바뀌었습니다. 다시 확인하세요.');
    return registerDeviceErasureKey(store,req.userId,receiptToken,()=>{
      if(!hasLiveSession(store.db,{tokenHash:requestSessionHash(req),userId:req.userId,csrf:String(req.headers['x-csrf-token'])}))throw new ApiError(401,'로그인이 만료되었습니다. 다시 로그인하세요.');
    });
  });
  app.post('/api/account/deletion-result',{config:{rateLimit:{max:20,timeWindow:'1 minute'}}},async req=>{
    const {receiptToken}=z.object({receiptToken:deletionToken}).strict().parse(req.body);
    return {completed:deletionReceiptCompleted(store,receiptToken)};
  });
  app.post('/api/account/delete', {config:{rateLimit:{max:5,timeWindow:'1 minute'}}}, async(req,reply)=>{
    const body=z.object({currentPassword:passwordInput,confirmation:z.literal('계정과 데이터 삭제'),successors:z.record(id,id).default({}),receiptToken:deletionToken.optional()}).strict().parse(req.body);
    const currentHash=storedPasswordHash(store.db,req.userId);
    if(!currentHash||!await passwordMatches(body.currentPassword,currentHash))throw new ApiError(400,'현재 비밀번호를 확인하세요.');
    const result=deleteAccount(store,req.userId,body.successors,()=>{
      // Password hashing yields: check the live session and credentials again
      // under the same write lock used by deletion, including other processes.
      if(!hasLiveSession(store.db,{tokenHash:requestSessionHash(req),userId:req.userId,csrf:String(req.headers['x-csrf-token'])}))throw new ApiError(401,'로그인이 만료되었습니다. 다시 로그인하세요.');
      if(storedPasswordHash(store.db,req.userId)!==currentHash)throw new ApiError(409,'비밀번호가 변경되었습니다. 다시 로그인하세요.');
    },()=>{if(body.receiptToken)recordDeletionReceipt(store,body.receiptToken);});
    clearSessionCookie(reply);
    return {ok:true,...result};
  });
  app.get('/api/me', async req => store.atomic(() => {
    // Middleware may have authenticated before a concurrent logout or deletion.
    // Read the live session and account summary under one database transaction.
    const session = findActiveSession(store.db, requestSessionHash(req));
    const user = store.db.prepare('SELECT id,name FROM users WHERE id=?').get(req.userId);
    if(!session||session.userId!==req.userId||!user)throw new ApiError(401,'로그인이 만료되었습니다. 다시 로그인하세요.');
    return { user: { id: String(user.id), name: String(user.name) }, csrf: session.csrf, groups: store.groups(req.userId), consent: store.consent(req.userId) } satisfies AccountSummary;
  }));
  app.post('/api/groups', async req => store.createGroup(req.userId, z.object({ name: z.string().trim().min(1).max(60) }).strict().parse(req.body).name));
  app.post('/api/invites/join', async req => store.join(req.userId, z.object({ token: z.string().min(20).max(100) }).strict().parse(req.body).token));
  app.get<{ Params: { groupId: string } }>('/api/groups/:groupId/members', async req => store.members(req.userId, id.parse(req.params.groupId)));
  app.get<{Params:{groupId:string}}>('/api/groups/:groupId/categories',async req=>store.groupCategories(req.userId,id.parse(req.params.groupId)));
  app.post<{Params:{groupId:string}}>('/api/groups/:groupId/categories',async req=>store.addGroupCategory(req.userId,id.parse(req.params.groupId),req.body));
  app.put<{Params:{groupId:string;categoryId:string}}>('/api/groups/:groupId/categories/:categoryId',async req=>store.updateGroupCategory(req.userId,id.parse(req.params.groupId),id.parse(req.params.categoryId),req.body));
  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/invites', async req => store.invite(req.userId, id.parse(req.params.groupId)));
  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/invites/revoke', async req => {
    const body=z.object({token:z.string().min(20).max(100)}).strict().parse(req.body);
    return store.revokeInvite(req.userId,id.parse(req.params.groupId),body.token);
  });
  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/leave', async req => { store.leave(req.userId, id.parse(req.params.groupId)); return { ok: true }; });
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
  app.get<{ Params: { groupId: string } }>('/api/groups/:groupId/dashboards', async req => store.dashboards(req.userId, id.parse(req.params.groupId)));
  app.put<{ Params: { groupId: string; dashboardId: string } }>('/api/groups/:groupId/dashboards/:dashboardId', async req => {
    const body = z.object({ revision: z.number().int().nonnegative(), document: z.unknown() }).strict().parse(req.body);
    return store.saveDashboard(req.userId, id.parse(req.params.groupId), id.parse(req.params.dashboardId), body.revision, body.document);
  });
  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/query', async req => {
    const query = querySchema.parse(req.body); const groupId = id.parse(req.params.groupId);
    store.member(req.userId, groupId); if (query.ownerId) store.member(query.ownerId, groupId);
    const rows = selectTransactions(store.transactions(req.userId, groupId), query);
    return { summary: summarize(rows), transactions: rows };
  });
  app.put('/api/consent', async req => {
    const body = z.object({ enabled: z.boolean(), version: z.literal('patterns-v1') }).strict().parse(req.body);
    return store.setConsent(req.userId, body.enabled);
  });
  app.post<{Params:{groupId:string}}>('/api/groups/:groupId/design', async req => {
    const body=z.object({prompt:z.string().trim().min(1).max(1200),document:dashboardSchema}).strict().parse(req.body);
    return ai.design(req.userId,id.parse(req.params.groupId),body.prompt,body.document);
  });
  app.post<{Params:{groupId:string}}>('/api/groups/:groupId/chat', async req => {
    const body=z.object({prompt:z.string().trim().min(1).max(1200)}).strict().parse(req.body);
    return ai.chat(req.userId,id.parse(req.params.groupId),body.prompt);
  });
  registerEmailVerificationApi(app,store,options.verificationMail);
  registerPasswordRecoveryApi(app,store,options.recoveryMail);
  app.addHook('onClose',async()=>{await options.model?.close?.();});
  return { app, store };
}

declare module 'fastify' { interface FastifyRequest { userId: string } }
