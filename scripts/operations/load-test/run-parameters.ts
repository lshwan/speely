import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { transactionSaveLimit } from '../../../domain/contracts';
import type { ClientAddressMode } from './load-client';

/** A run against anything but the temporary local server stays this small. */
export const remoteCaps = { users: 8, stageSeconds: 120, stages: 3 } as const;

export const usage = `Usage: npx tsx scripts/operations/load-test/load-test.ts [options]
  --stages 5,20,50          concurrent virtual users per stage (users stay on into later stages)
  --stage-seconds 60        length of each stage
  --import-rows 20          rows per statement import (1-${transactionSaveLimit})
  --probe-only              no load and no accounts: only the rate-limit probe
  --target <url>            an already running server instead of a temporary local one
  --confirm-remote <host>   required with every --target; must equal its host name
  --client-addresses real|simulated
                            with --target: real (default) sends no X-Forwarded-For;
                            simulated appends one synthetic address per user and needs the
                            target to trust this host in SPEELY_TRUST_PROXY
  --uncapped                lifts the caps for a --target on a private (RFC 1918) address,
                            e.g. a temporary VM reached from a generator VM beside it`;

export type RunParameters = {
  target: string | undefined;
  clientAddresses: ClientAddressMode;
  probeOnly: boolean;
  stages: number[];
  stageSeconds: number;
  importRows: number;
};

function positiveInteger(name: string, raw: string): number {
  if (!/^[1-9]\d*$/.test(raw)) throw new Error(`--${name} must be a positive integer.\n${usage}`);
  return Number(raw);
}

/** RFC 1918 addresses: reachable only inside a network, never the public load balancer. */
function isPrivateAddress(url: URL): boolean {
  return /^(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$/.test(url.hostname);
}

/**
 * Every --target is confirmed by name, loopback included: a tunnel to a VM or the local beta
 * also answers on 127.0.0.1. Only the temporary server this script starts needs no confirmation.
 */
function checkTarget(
  target: string,
  run: {
    confirmation: string | undefined;
    uncapped: boolean;
    stages: ReadonlyArray<number>;
    stageSeconds: number;
  },
): void {
  const url = new URL(target);
  if (url.pathname !== '/' || url.search)
    throw new Error('--target is an origin, e.g. https://host.');
  if (run.confirmation !== url.hostname)
    throw new Error(`--target needs --confirm-remote ${url.hostname}, given only with approval.`);
  if (run.uncapped && !isPrivateAddress(url))
    throw new Error('--uncapped is only for a private address; any other target stays capped.');
  if (run.uncapped) return;
  if (
    Math.max(0, ...run.stages) > remoteCaps.users ||
    run.stageSeconds > remoteCaps.stageSeconds ||
    run.stages.length > remoteCaps.stages
  )
    throw new Error(
      `A --target run is capped at ${remoteCaps.users} users, ${remoteCaps.stages} stages of ${remoteCaps.stageSeconds} s.`,
    );
}

export function parseRunParameters(argv: ReadonlyArray<string>): RunParameters {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      stages: { type: 'string', default: '5,20,50' },
      'stage-seconds': { type: 'string', default: '60' },
      'import-rows': { type: 'string', default: '20' },
      'probe-only': { type: 'boolean', default: false },
      target: { type: 'string' },
      'confirm-remote': { type: 'string' },
      'client-addresses': { type: 'string' },
      uncapped: { type: 'boolean', default: false },
    },
    strict: true,
  });

  const probeOnly = values['probe-only'];
  const stages = probeOnly
    ? []
    : values.stages.split(',').map(stage => positiveInteger('stages', stage.trim()));
  const stageSeconds = positiveInteger('stage-seconds', values['stage-seconds']);
  const importRows = positiveInteger('import-rows', values['import-rows']);
  if (importRows > transactionSaveLimit)
    throw new Error(`--import-rows must be at most ${transactionSaveLimit}.`);
  if (stages.some((users, index) => index > 0 && users < (stages[index - 1] ?? 0)))
    throw new Error('--stages must not decrease: users stay on into later stages.');

  const clientAddresses = values['client-addresses'] ?? (values.target ? 'real' : 'simulated');
  if (clientAddresses !== 'real' && clientAddresses !== 'simulated')
    throw new Error(`--client-addresses must be real or simulated.\n${usage}`);
  if (!values.target && clientAddresses !== 'simulated')
    throw new Error(
      'The temporary server trusts this generator; --client-addresses real needs --target.',
    );

  if (values.target === '') throw new Error('--target needs an origin, e.g. https://host.');
  if (values.uncapped && !values.target) throw new Error('--uncapped needs --target.');
  if (values.target)
    checkTarget(values.target, {
      confirmation: values['confirm-remote'],
      uncapped: values.uncapped,
      stages,
      stageSeconds,
    });
  return { target: values.target, clientAddresses, probeOnly, stages, stageSeconds, importRows };
}

/** Every parameter that distinguishes two runs is in the name, so runs never overwrite each other. */
export function reportPath(parameters: RunParameters, startedAt: Date): string {
  const target = parameters.target
    ? new URL(parameters.target).host.replace(/[^\w.-]/g, '_')
    : 'temporary-local';
  const load = parameters.probeOnly
    ? ['probe-only']
    : [
        `stages-${parameters.stages.join('-')}`,
        `stage-${parameters.stageSeconds}s`,
        `import-${parameters.importRows}`,
      ];
  const name = [
    target,
    `clients-${parameters.clientAddresses}`,
    ...load,
    startedAt.toISOString().replace(/[:.]/g, '-'),
  ].join('_');
  return resolve('reports/load-test', `${name}.json`);
}
