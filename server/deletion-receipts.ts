import {hash,type Store} from './store';
// A receipt can only report completion. It grants no account or ledger access.
// Store neither the capability itself nor any account identity or spending data.
export const deletionReceiptLifetime=7*86400_000;
export function initializeDeletionReceipts(store:Store){
 store.db.exec('CREATE TABLE IF NOT EXISTS deletion_receipts(token_hash TEXT PRIMARY KEY,expires INTEGER NOT NULL)');
}
export function recordDeletionReceipt(store:Store,token:string){
 store.db.prepare('DELETE FROM deletion_receipts WHERE expires<=?').run(Date.now());
 store.db.prepare('INSERT INTO deletion_receipts VALUES(?,?)').run(hash(token),Date.now()+deletionReceiptLifetime);
}
export function deletionReceiptCompleted(store:Store,token:string){
 store.db.prepare('DELETE FROM deletion_receipts WHERE expires<=?').run(Date.now());
 return !!store.db.prepare('SELECT 1 FROM deletion_receipts WHERE token_hash=? AND expires>?').get(hash(token),Date.now());
}
