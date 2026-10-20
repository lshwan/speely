import type {FastifyInstance} from 'fastify';
import type {Store} from '../store';
import type {JevClient} from '../model/jev-client';
import {ApiError} from '../api-errors';
import {hasLiveSession,sessionCookieName,sessionTokenHash} from '../auth/sessions';
import {readExtraction} from './service';

/** A 40-section import sends one request per section in sequence. */
const extractionRequestsPerMinute=90;

export function registerExtractionRoutes(app:FastifyInstance,store:Store,jev:JevClient):void{
  app.post('/api/extraction/read',{config:{rateLimit:{max:extractionRequestsPerMinute,timeWindow:'1 minute'}}},async request=>{
    const token=request.cookies[sessionCookieName];
    if(!token)throw new ApiError(401,'로그인이 필요합니다.');
    const tokenHash=sessionTokenHash(token);

    return readExtraction({
      jev,
      userId:request.userId,
      input:request.body,
      stillAuthorized:()=>hasLiveSession(store.db,{tokenHash,userId:request.userId})
    });
  });
}
