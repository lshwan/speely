import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {ApiError,hash,type Store} from './store';
import {EmailVerification} from './email-verification';
import {PasswordResetGrants} from './password-reset-grants';
import {passwordInput} from './passwords';

export interface RecoveryMailDelivery {
 sendPasswordReset(message:{to:string;token:string;expiresAt:number}):Promise<void>;
}
export const recoveryRequestPath='/api/auth/recovery/request';
export const recoveryConfirmPath='/api/auth/recovery/confirm';
export function registerPasswordRecoveryApi(app:FastifyInstance,store:Store,delivery?:RecoveryMailDelivery){
 const grants=delivery?new PasswordResetGrants(store):null;
 const proof=delivery?new EmailVerification(store):null;
 const available=()=>{if(!grants||!proof||!delivery)throw new ApiError(503,'계정 복구 메일 발송이 아직 준비되지 않았어요.');return{grants,proof,delivery};};
 app.post(recoveryRequestPath,{config:{rateLimit:{max:3,timeWindow:'1 minute'}}},async req=>{
  const {grants,proof,delivery}=available();
  const {email}=z.object({email:z.email().max(254).transform(s=>s.toLowerCase())}).strict().parse(req.body);
  const user=store.db.prepare('SELECT id FROM users WHERE email=?').get(email);
  // Identical public response for absent, unverified and deliverable accounts.
  // Delivery errors must not disclose whether an address is registered.
  if(user&&proof.isVerified(String(user.id))){
   const userId=String(user.id),grant=grants.issue(userId,Date.now()+30*60_000,()=>proof.isVerified(userId));
   try{await delivery.sendPasswordReset({to:email,token:grant.token,expiresAt:grant.expiresAt});}
   catch{store.db.prepare('DELETE FROM password_reset_grants WHERE token_hash=? AND user_id=?').run(hash(grant.token),userId);}
  }
  return {ok:true,message:'인증된 계정이면 복구 안내를 보내드립니다. 메일이 오지 않으면 잠시 후 다시 시도하세요.'};
 });
 app.post(recoveryConfirmPath,{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async req=>{
  const {grants}=available();
  const {token,newPassword}=z.object({token:z.string().regex(/^[a-f0-9]{64}$/),newPassword:passwordInput}).strict().parse(req.body);
  return grants.resetPassword(token,newPassword);
 });
}
