import { apiSend } from '../api';
import { acknowledgementSchema } from '../../domain/contracts';

const patternConsentVersion = 'patterns-v1';

async function choosePatternConsent(enabled: boolean): Promise<void> {
  await apiSend(acknowledgementSchema, '/consent', {
    method: 'PUT',
    body: { enabled, version: patternConsentVersion },
  });
}

/** Records on the server whether this account takes part in improving shared spending patterns. */
export function usePatternConsent(): (enabled: boolean) => Promise<void> {
  return choosePatternConsent;
}
