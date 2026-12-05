import { apiSend } from '../api';
import { acknowledgementSchema } from '../../domain/contracts';
import { patternConsentVersion, type PatternConsentChoice } from '../../domain/account-contracts';

async function choosePatternConsent(enabled: boolean): Promise<void> {
  await apiSend(acknowledgementSchema, '/consent', {
    method: 'PUT',
    body: { enabled, version: patternConsentVersion } satisfies PatternConsentChoice,
  });
}

/** Records on the server whether this account takes part in improving shared spending patterns. */
export function usePatternConsent(): (enabled: boolean) => Promise<void> {
  return choosePatternConsent;
}
