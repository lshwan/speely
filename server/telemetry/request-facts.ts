import type { IncomingHttpHeaders } from 'node:http';
import type { RequestRecord } from './log-records';

/** Read as `<web|android|ios>/<version>` when a client sends it; otherwise the kind is inferred from Origin or Sec-Fetch-Mode. */
export const clientHeader = 'x-speely-client';

type ClientFacts = RequestRecord['client'];

type UserAgentFamily = RequestRecord['userAgentFamily'];

const clientHeaderFormat = /^(web|android|ios)\/(\d{1,4}(?:\.\d{1,4}){0,3}(?:-[\w.]{1,20})?)$/;

/** Capacitor's origins: Android serves the bundle from https://localhost, iOS from capacitor://localhost. */
const clientKindByOrigin: Readonly<Record<string, ClientFacts['kind']>> = Object.freeze({
  'https://localhost': 'android',
  'capacitor://localhost': 'ios',
});

function headerText(header: string | string[] | undefined): string {
  return (Array.isArray(header) ? header[0] : header) ?? '';
}

export function clientOf(headers: IncomingHttpHeaders): ClientFacts {
  const declared = clientHeaderFormat.exec(headerText(headers[clientHeader]));
  if (declared?.[1] === 'web' || declared?.[1] === 'android' || declared?.[1] === 'ios')
    return { kind: declared[1], version: declared[2] };
  const byOrigin = clientKindByOrigin[headerText(headers.origin)];
  if (byOrigin) return { kind: byOrigin };
  return { kind: headerText(headers['sec-fetch-mode']) ? 'web' : 'unknown' };
}

const userAgentFamilies: readonly (readonly [UserAgentFamily, RegExp])[] = Object.freeze([
  ['google-health-check', /GoogleHC\//],
  ['curl', /^curl\//],
  ['android-webview', /Android.*; wv\)/],
  ['ios-webview', /(iPhone|iPad).*AppleWebKit(?!.*Safari\/)/],
  ['samsung', /SamsungBrowser\//],
  ['edge', /Edg(A|iOS)?\//],
  ['firefox', /(Firefox|FxiOS)\//],
  ['chrome', /(Chrome|CriOS)\//],
  ['safari', /Safari\//],
] as const);

export function userAgentFamilyOf(headers: IncomingHttpHeaders): UserAgentFamily {
  const userAgent = headerText(headers['user-agent']).slice(0, 512);
  if (!userAgent) return 'none';
  return userAgentFamilies.find(([, pattern]) => pattern.test(userAgent))?.[0] ?? 'other';
}

/** The first language tag only (`ko-KR`), not the whole preference list. */
export function acceptLanguageOf(headers: IncomingHttpHeaders): string | undefined {
  const first = headerText(headers['accept-language']).split(/[,;]/)[0].trim();
  return /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/.test(first) ? first : undefined;
}

/** The media type without parameters (no boundary, no charset). */
export function mediaTypeOf(header: unknown): string | undefined {
  if (typeof header !== 'string') return undefined;
  const mediaType = header.split(';')[0].trim().toLowerCase();
  return /^[a-z]+\/[\w.+-]{1,60}$/.test(mediaType) ? mediaType : undefined;
}

export function nonNegativeIntegerOf(header: unknown): number | undefined {
  const length = Number(header);
  return header !== undefined && Number.isSafeInteger(length) && length >= 0 ? length : undefined;
}

export function rateLimitOf(
  limitHeader: unknown,
  remainingHeader: unknown,
): RequestRecord['rateLimit'] {
  const limit = nonNegativeIntegerOf(limitHeader);
  const remaining = nonNegativeIntegerOf(remainingHeader);
  return limit === undefined || remaining === undefined ? undefined : { limit, remaining };
}

export function httpVersionOf(version: string): RequestRecord['httpVersion'] {
  if (version === '1.0' || version === '1.1' || version === '2.0' || version === '3.0')
    return version;
  return version === '2' ? '2.0' : undefined;
}
