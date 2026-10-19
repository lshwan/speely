import {type Store} from '../store';
import {ApiError} from '../api-errors';
import {hash} from '../hashing';

// A receipt can only report completion. It grants no account or ledger access.
// Store neither the capability itself nor any account identity or spending data.
export const deletionReceiptLifetime=7*86400_000;

export function initializeDeletionReceipts(store:Store){
  store.db.exec(`CREATE TABLE IF NOT EXISTS deletion_receipts(token_hash TEXT PRIMARY KEY,expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS device_erasure_keys(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE)`);
}

export function recordDeletionReceipt(store:Store,token:string){
  store.db.prepare('DELETE FROM deletion_receipts WHERE expires<=?').run(Date.now());
  store.db.prepare('INSERT INTO deletion_receipts VALUES(?,?) ON CONFLICT(token_hash) DO UPDATE SET expires=MAX(deletion_receipts.expires,excluded.expires)').run(hash(token),Date.now()+deletionReceiptLifetime);
}

export function deletionReceiptCompleted(store:Store,token:string){
  store.db.prepare('DELETE FROM deletion_receipts WHERE expires<=?').run(Date.now());
  return !!store.db.prepare('SELECT 1 FROM deletion_receipts WHERE token_hash=? AND expires>?').get(hash(token),Date.now());
}

// While the account exists, bind an opaque per-browser capability to its owner.
// Deletion copies only its hash into the existing anonymous completion receipts.
export function registerDeviceErasureKey(store:Store,userId:string,token:string,reauthorize:()=>void=()=>{}){
  return store.atomic(()=>{
    reauthorize();
    const tokenHash=hash(token);

    if(store.db.prepare('SELECT 1 FROM deletion_receipts WHERE token_hash=?').get(tokenHash))
      throw new ApiError(409,'기기 삭제 확인 키를 새로 준비하세요.');

    const existing=store.db.prepare('SELECT user_id FROM device_erasure_keys WHERE token_hash=?').get(tokenHash);

    if(existing){
      if(existing.user_id!==userId)throw new ApiError(409,'기기 삭제 확인 키를 새로 준비하세요.');
      return {ok:true};
    }

    if(Number(store.db.prepare('SELECT COUNT(*) AS n FROM device_erasure_keys WHERE user_id=?').get(userId)?.n)>=100)
      throw new ApiError(429,'이 계정의 기기 삭제 확인 연결 한도에 도달했어요.');

    store.db.prepare('INSERT INTO device_erasure_keys VALUES(?,?)').run(tokenHash,userId);
    return {ok:true};
  });
}

export function recordDeviceErasureCompletion(store:Store,userId:string){
  if(!store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='device_erasure_keys'").get())return;
  const expires=Date.now()+deletionReceiptLifetime;

  store.db.prepare(`INSERT INTO deletion_receipts(token_hash,expires)
  SELECT token_hash,? FROM device_erasure_keys WHERE user_id=?
  ON CONFLICT(token_hash) DO UPDATE SET expires=MAX(deletion_receipts.expires,excluded.expires)`).run(expires,userId);
}
