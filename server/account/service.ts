import type { Store } from '../store';
import { hasCategoryConsent, insertCategoryConsent } from './category-consents';

/** Records the account's categorization agreement once; a repeat changes nothing. */
export function agreeToCategories(
  store: Store,
  accountId: string,
): Promise<'recorded' | 'already-agreed'> {
  return store.atomic(async () => {
    if (await hasCategoryConsent(store.db, accountId)) return 'already-agreed';
    await insertCategoryConsent(store.db, accountId);
    return 'recorded';
  });
}
