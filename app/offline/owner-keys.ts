import { assertOwnerWritable } from '../account/deleted-account-storage';
import { requestResult, transactionDone } from './indexed-db';

/** The owner's non-extractable AES-GCM key from the database's `keys` store, created on first use. */
export async function ownerEncryptionKey(
  database: IDBDatabase,
  ownerId: string,
  abortMessage: string,
): Promise<CryptoKey> {
  const existing = (await requestResult(
    database.transaction('keys').objectStore('keys').get(ownerId),
  )) as CryptoKey | undefined;
  if (existing) return existing;
  const generated = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const transaction = database.transaction('keys', 'readwrite');
  const completed = transactionDone(transaction, abortMessage);
  const keys = transaction.objectStore('keys');
  await assertOwnerWritable(transaction, ownerId);
  // Another window may have stored a key while this one generated its own.
  const raced = (await requestResult(keys.get(ownerId))) as CryptoKey | undefined;
  if (!raced) keys.put(generated, ownerId);
  await completed;
  return raced ?? generated;
}
