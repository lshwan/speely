import { recoveryRequestPath } from '../../../server/account/password-recovery-api';
import { createSessionClient, type LoadTarget } from './load-client';

/** Above every per-address limit on the probed route (3 a minute), so a bucket that holds must refuse one of these. */
export const spoofProbeAttempts = 6;

export type SpoofVerdict = 'held' | 'evaded';

export type DistinctClientVerdict = 'separate' | 'shared' | 'not-checkable';

export type RateLimitProbe = {
  route: string;
  spoofedStatuses: number[];
  spoofVerdict: SpoofVerdict;
  otherClientStatus: number | undefined;
  distinctClientVerdict: DistinctClientVerdict;
};

/** Rotating the client-supplied X-Forwarded-For entries must still land every attempt in one bucket. */
export function judgeSpoofProbe(statuses: ReadonlyArray<number>): SpoofVerdict {
  return statuses.includes(429) ? 'held' : 'evaded';
}

export function judgeDistinctClient(
  target: Pick<LoadTarget, 'clientAddresses'>,
  otherClientStatus: number | undefined,
): DistinctClientVerdict {
  if (target.clientAddresses === 'real' || otherClientStatus === undefined) return 'not-checkable';
  return otherClientStatus === 429 ? 'shared' : 'separate';
}

const probedRoute = `POST ${recoveryRequestPath}`;

/**
 * Spends one client's per-address budget on password recovery with an empty body (refused before
 * any mail is sent), each attempt claiming a different address in X-Forwarded-For, then asks as a
 * second client. Under `real` client addresses there is only one source address, so the second
 * check needs a run from another host.
 */
export async function probeRateLimits(options: {
  target: LoadTarget;
  probeClientAddress: string;
  otherClientAddress: string;
}): Promise<RateLimitProbe> {
  const { target } = options;
  const prober = createSessionClient({
    target,
    clientAddress: options.probeClientAddress,
    recorder: undefined,
  });
  const spoofedStatuses: number[] = [];

  for (let i = 0; i < spoofProbeAttempts; i++) {
    const response = await prober.request({
      route: probedRoute,
      path: recoveryRequestPath,
      method: 'POST',
      body: {},
      spoofedForwardedFor: `203.0.113.${i + 1}`,
    });
    spoofedStatuses.push(response.status);
  }

  const otherClientStatus =
    target.clientAddresses === 'simulated'
      ? (
          await createSessionClient({
            target,
            clientAddress: options.otherClientAddress,
            recorder: undefined,
          }).request({ route: probedRoute, path: recoveryRequestPath, method: 'POST', body: {} })
        ).status
      : undefined;

  return {
    route: probedRoute,
    spoofedStatuses,
    spoofVerdict: judgeSpoofProbe(spoofedStatuses),
    otherClientStatus,
    distinctClientVerdict: judgeDistinctClient(target, otherClientStatus),
  };
}
