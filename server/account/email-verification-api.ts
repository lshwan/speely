import {withMailDeadline} from '../mail/mail-deadline';
import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {ApiError,hash,type Store} from '../store';
import {passwordInput,passwordMatches} from './passwords';
import {EmailVerification} from './email-verification';

export interface VerificationMailDelivery {
 sendVerification(message:{to:string;token:string;expiresAt:number},options:{signal:AbortSignal}):Promise<void>;
}
export function registerEmailVerificationApi(app:FastifyInstance,store:Store,delivery?:VerificationMailDelivery){
 const proof=delivery?new EmailVerification(store):null;
 const available=()=>{if(!proof||!delivery)throw new ApiError(503,'이메일 인증 발송이 아직 준비되지 않았어요.');return {proof,delivery};};
 app.get('/api/account/email-verification',async req=>({available:!!proof,verified:proof?proof.isVerified(req.userId):false}));
 app.post('/api/account/email-verification/request',{config:{rateLimit:{max:3,timeWindow:'1 minute'}}},async req=>{
  const {proof,delivery}=available();
  const {currentPassword}=z.object({currentPassword:passwordInput}).strict().parse(req.body);
  const user=store.db.prepare('SELECT password FROM users WHERE id=?').get(req.userId);
  if(!user||!await passwordMatches(currentPassword,String(user.password)))throw new ApiError(400,'현재 비밀번호를 확인하세요.');
  const grant=proof.issue(req.userId,()=>{
   // Password hashing yielded; logout, expiry, deletion and credential changes
   // must be rechecked inside the same write transaction as issuance.
   const live=store.db.prepare('SELECT 1 FROM sessions WHERE token_hash=? AND user_id=? AND expires>?').get(hash(req.cookies.speely_session!),req.userId,Date.now());
   return !!live&&store.db.prepare('SELECT password FROM users WHERE id=?').get(req.userId)?.password===user.password;
  });
  try{await withMailDeadline(signal=>delivery.sendVerification({to:grant.email,token:grant.token,expiresAt:grant.expiresAt},{signal}));}
  catch{
   // Delivery may have happened despite an error. Retire exactly this link,
   // preserving a newer request that was issued while delivery was pending.
   store.db.prepare('DELETE FROM email_verification_grants WHERE token_hash=? AND user_id=?').run(hash(grant.token),req.userId);
   throw new ApiError(503,'인증 메일 발송을 확인하지 못했어요. 잠시 후 다시 요청하세요.');
  }
  return {ok:true};
 });
 app.post('/api/account/email-verification/confirm',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async req=>{
  const {proof}=available();const {token}=z.object({token:z.string().regex(/^[a-f0-9]{64}$/)}).strict().parse(req.body);
  return proof.confirm(req.userId,token);
 });
}
