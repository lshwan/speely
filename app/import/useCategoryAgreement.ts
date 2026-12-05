import { apiSend } from '../api';
import { acknowledgementSchema } from '../../domain/contracts';
import { categoryConsentVersion } from '../../domain/jev-category';

async function agreeToCategories(): Promise<void> {
  await apiSend(acknowledgementSchema, '/consent/categories', {
    method: 'PUT',
    body: { version: categoryConsentVersion },
  });
}

/** Records on the server that this account agreed to categorization suggestions. */
export function useCategoryAgreement(): () => Promise<void> {
  return agreeToCategories;
}
