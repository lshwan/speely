import { describe, expect, it } from 'vitest';
import type { LogEntry } from '../../scripts/operations/staging/cloud-logging';
import {
  parsePlannedOutages,
  serverErrorResponseFilter,
  serverErrorResponses,
} from '../../scripts/operations/staging/server-error-responses';

function loadBalancerEntry(status: number, timestamp = '2026-10-24T03:00:00.123456789Z'): LogEntry {
  return { timestamp, resource: { type: 'http_load_balancer' }, httpRequest: { status } };
}

function serverEntry(severity: string, payload: Record<string, unknown>): LogEntry {
  return {
    severity,
    timestamp: '2026-10-24T03:00:00Z',
    resource: { type: 'gce_instance' },
    jsonPayload: { runtime: { instance: 'staging-app' }, ...payload },
  };
}

const reboot = parsePlannedOutages('2026-10-24T02:00:00Z 2026-10-24T02:05:00Z\n');

describe('staging 5xx log check', () => {
  it('fails on a handled 503 the server answered and logged at WARNING, and on the load balancer’s own 502', () => {
    const answered = serverEntry('WARNING', { event: 'http.request', status: 503 });
    const gateway = loadBalancerEntry(502);
    expect(serverErrorResponses([answered, gateway], reboot)).toEqual([answered, gateway]);
  });

  it('passes 4xx refusals, successful requests, records without a status and upstream statuses no client got', () => {
    expect(
      serverErrorResponses(
        [
          serverEntry('INFO', { event: 'http.request', status: 409 }),
          serverEntry('INFO', { event: 'http.request', status: 200 }),
          serverEntry('INFO', { event: 'server.started' }),
          serverEntry('WARNING', { event: 'jev.call', outcome: 'http_error', httpStatus: 503 }),
          serverEntry('WARNING', { event: 'mail.sent', httpStatus: 500 }),
          loadBalancerEntry(404),
        ],
        reboot,
      ),
    ).toEqual([]);
  });

  it('excuses a load balancer 502 inside a planned outage and fails the same 502 outside it', () => {
    const duringReboot = loadBalancerEntry(502, '2026-10-24T02:03:00.5Z');
    const afterReboot = loadBalancerEntry(502, '2026-10-24T02:30:00Z');
    expect(serverErrorResponses([duringReboot, afterReboot], reboot)).toEqual([afterReboot]);
    expect(serverErrorResponses([duringReboot], [])).toEqual([duringReboot]);
  });

  it('never excuses a 5xx the server itself answered during a planned outage', () => {
    const answered = {
      ...serverEntry('ERROR', { event: 'http.request', status: 500 }),
      timestamp: '2026-10-24T02:03:00Z',
    };
    expect(serverErrorResponses([answered], reboot)).toEqual([answered]);
  });

  it('asks Cloud Logging for both sources since the run started, leaving out the planned outages', () => {
    const filter = serverErrorResponseFilter('2026-10-24T00:00:00Z', reboot);
    expect(filter).toContain('(timestamp>="2026-10-24T00:00:00Z")');
    expect(filter).toContain('(httpRequest.status>=500)');
    expect(filter).toContain('(jsonPayload.event="http.request") AND (jsonPayload.status>=500)');
    expect(filter).toContain(
      'NOT ((timestamp>="2026-10-24T01:59:00.000Z") AND (timestamp<="2026-10-24T02:06:00.000Z"))',
    );
  });

  it('refuses a planned-outages line that is not two timestamps', () => {
    expect(() => parsePlannedOutages('2026-10-24T02:00:00Z\n')).toThrow();
    expect(parsePlannedOutages('')).toEqual([]);
  });
});
