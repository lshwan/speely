import { api } from '../api';
import { categoryConsentVersion } from '../../domain/jev-category';

async function agreeToCategories(): Promise<void> {
  await api('/consent/categories', 'PUT', { version: categoryConsentVersion });
}

/** Records on the server that this account agreed to categorization suggestions. */
export function useCategoryAgreement(): () => Promise<void> {
  return agreeToCategories;
}
