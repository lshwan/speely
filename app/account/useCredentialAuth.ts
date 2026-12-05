import { apiSend, ApiClientError, setCsrf } from '../api';
import { sessionCsrfSchema } from '../../domain/account-contracts';

type CredentialAuth = {
  authenticate: (
    mode: 'register' | 'login',
    fields: Record<string, FormDataEntryValue>,
  ) => Promise<void>;
  mayHaveRegistered: (error: unknown) => boolean;
};

const credentialAuth: CredentialAuth = Object.freeze({
  async authenticate(mode, fields) {
    const result = await apiSend(sessionCsrfSchema, `/auth/${mode}`, {
      method: 'POST',
      body: fields,
    });
    setCsrf(result.csrf);
  },
  mayHaveRegistered(error) {
    return (
      !(error instanceof ApiClientError) ||
      error.status === 0 ||
      error.status === 409 ||
      error.status >= 500
    );
  },
});

/** Sign-in and registration requests; a registration whose reply was lost, conflicted or failed upstream may still have created the account. */
export function useCredentialAuth(): CredentialAuth {
  return credentialAuth;
}
