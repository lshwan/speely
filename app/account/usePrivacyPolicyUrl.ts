import { privacyPolicyPath } from '../../domain/policy-pages';

/** Native shells load the app from a local origin, so they open the policy on their build's server. */
export function usePrivacyPolicyUrl(): string {
  const policyOrigin: string | undefined =
    import.meta.env.VITE_PUBLIC_WEB_ORIGIN || import.meta.env.VITE_API_ORIGIN;
  return policyOrigin ? new URL(privacyPolicyPath, policyOrigin).href : privacyPolicyPath;
}
