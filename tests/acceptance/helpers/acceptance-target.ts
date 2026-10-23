/** The base URL every acceptance case runs against, e.g. https://staging.speely.app. */
export const acceptanceUrlVariable = 'SPEELY_ACCEPTANCE_BASE_URL';

// Real users' ledgers live here; no acceptance case, build or phone may ever point at it.
const productionHosts: ReadonlySet<string> = new Set(['speely.app', 'www.speely.app']);

// Only for verifying the suite itself against a production-mode server on this Mac. Not 127.0.0.1: Playwright's
// API client sends the Secure session cookie over plain HTTP to localhost only.
const loopbackHost = 'localhost';

/** A deployed server behind HTTPS, or a production-mode server on this Mac's loopback. */
export type AcceptanceTarget = { kind: 'deployed' | 'loopback'; origin: string };

function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/\.$/, '');
}

/** Whether a URL points at production, however its host is spelled. */
export function isProductionUrl(url: URL): boolean {
  return productionHosts.has(hostOf(url));
}

/** The target named by SPEELY_ACCEPTANCE_BASE_URL; production, paths and anything not HTTPS or loopback are refused. */
export function parseAcceptanceTarget(value: string | undefined): AcceptanceTarget {
  if (!value)
    throw new Error(
      `${acceptanceUrlVariable} must name the deployment to test, e.g. https://staging.speely.app`,
    );

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${acceptanceUrlVariable} is not a URL: ${value}`);
  }

  const host = hostOf(url);
  if (isProductionUrl(url))
    throw new Error(
      `${acceptanceUrlVariable} names production (${host}); acceptance runs only against staging`,
    );
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error(
      `${acceptanceUrlVariable} must be a bare origin without credentials, path, query or fragment`,
    );

  if (url.protocol === 'https:') return { kind: 'deployed', origin: url.origin };
  if (url.protocol === 'http:' && host === loopbackHost)
    return { kind: 'loopback', origin: url.origin };
  throw new Error(
    `${acceptanceUrlVariable} must be HTTPS, or http://localhost:<port> for a local production-mode server`,
  );
}

/** The origin a phone build or phone run may use: a deployed HTTPS target only, never loopback or production. */
export function phoneAcceptanceOrigin(value: string | undefined): string {
  const target = parseAcceptanceTarget(value);
  if (target.kind !== 'deployed')
    throw new Error(
      `Phone acceptance cases run only against a deployed HTTPS URL, not ${target.origin}`,
    );
  return target.origin;
}
