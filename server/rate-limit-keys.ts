import { normalizeIP } from '@fastify/rate-limit';
import type { FastifyRequest } from 'fastify';

/** One account across all its devices: two devices polling every 30 s use about 16 of these a minute. */
const accountRequestsPerMinute = 300;

/** Requests without a session, per client address (one NAT can hold several households). */
const addressRequestsPerMinute = 180;

const accountKeyPrefix = 'account:';

function clientAddressKey(request: FastifyRequest): string {
  return `address:${normalizeIP(request.ip)}`;
}

// The session hook is app-wide and the limiter's hook is per route, so userId is already set here.
export function accountOrAddressKey(request: FastifyRequest): string {
  return request.userId ? accountKeyPrefix + request.userId : clientAddressKey(request);
}

export function requestsPerMinuteForKey(_request: FastifyRequest, key: string): number {
  return key.startsWith(accountKeyPrefix) ? accountRequestsPerMinute : addressRequestsPerMinute;
}

/** Credential and recovery routes stay keyed by client address, so extra accounts never buy extra attempts. */
export function addressRateLimit(max: number) {
  return { max, timeWindow: '1 minute', keyGenerator: clientAddressKey };
}
