import { forgetDeviceErasureKeys } from './device-erasure-keys';
import { forgetSelectedGroup } from '../selected-group';
import { forgetDeletionAttempts } from './deletion-attempts';
import { eraseNativeOutboxKey } from '../offline/native-outbox';
import { forgetLastSessionOf } from '../offline/last-session';
import { deleteLocalAccountStorage } from './deleted-account-storage';
import { capture, isAndroid } from '../native/capture';
import { finishAccountErasure, markAccountErasure } from './erasure-marker';

/** Deletes a deleted account's data from this device; safe to repeat after a partial run. */
export async function eraseLocalAccountData(ownerId: string): Promise<void> {
  markAccountErasure(ownerId);

  if (isAndroid) {
    const sources = await capture.sources();
    if (sources.ownerId === ownerId)
      await capture.configure({ ownerId, enabled: false, packages: [], senders: [] });
  }

  forgetSelectedGroup(ownerId);
  await deleteLocalAccountStorage(ownerId);
  await forgetLastSessionOf(ownerId);
  await eraseNativeOutboxKey(ownerId);

  const { releaseLocalModels } = await import('../model/local-model');
  await releaseLocalModels();
}

/** Drops the last records of an erased account, after its data is gone. */
export function forgetErasedAccount(ownerId: string): void {
  forgetDeviceErasureKeys(ownerId);
  forgetDeletionAttempts(ownerId);
  finishAccountErasure();
}
