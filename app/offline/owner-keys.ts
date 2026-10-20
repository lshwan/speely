import { assertOwnerWritable } from '../account/deleted-account-storage';
import { requestResult, transactionDone } from './indexed-db';

const ownerKeyAlgorithm = Object.freeze({ name: 'AES-GCM', length: 256 }) satisfies AesKeyGenParams;

const ownerKeyUsages: readonly KeyUsage[] = ['encrypt', 'decrypt'];

/** The owner's non-extractable AES-GCM key from the database's `keys` store, created on first use. */
export async function ownerEncryptionKey(
  database: IDBDatabase,
  ownerId: string,
  abortMessage: string,
): Promise<CryptoKey> {
  const keyStore = database.transaction('keys').objectStore('keys');
  const existing = await requestResult(keyStore.get(ownerId));

  if (existing instanceof CryptoKey) return existing;

  const generated = await crypto.subtle.generateKey(ownerKeyAlgorithm, false, [...ownerKeyUsages]);
  return storeUnlessAnotherWindowDid({ database, ownerId, generated, abortMessage });
}

type StoreOwnerKeyOptions = {
  database: IDBDatabase;
  ownerId: string;
  generated: CryptoKey;
  abortMessage: string;
};

async function storeUnlessAnotherWindowDid({
  database,
  ownerId,
  generated,
  abortMessage,
}: StoreOwnerKeyOptions): Promise<CryptoKey> {
  const transaction = database.transaction('keys', 'readwrite');
  const completed = transactionDone(transaction, abortMessage);
  const keyStore = transaction.objectStore('keys');
  await assertOwnerWritable(transaction, ownerId);

  // Another window may have stored a key while this one generated its own.
  const stored = await requestResult(keyStore.get(ownerId));
  const ownerKey = stored instanceof CryptoKey ? stored : generated;
  if (ownerKey === generated) keyStore.put(generated, ownerId);

  await completed;
  return ownerKey;
}
