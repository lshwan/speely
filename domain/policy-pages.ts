const publicSiteOrigin = 'https://speely.app';

export const privacyPolicyPath = '/privacy';
export const accountDeletionPath = '/account-deletion';

/** Absolute, because the native shells load the app from a local origin, not the server. */
export const privacyPolicyUrl = `${publicSiteOrigin}${privacyPolicyPath}`;
