import {
  defaultAppApiPort,
  deviceServerPort,
  modelProxyPort,
} from '../../device/helpers/device-settings';

// Each Playwright worker owns one server slot: its own web and API ports,
// database and per-IP rate-limit budget. playwright.config.ts starts them.
const defaultWorkerCount = 4;
const maximumWorkerCount = 8;
const highestPort = 65535;
// All eight slots above each default stay clear of reservedPortRanges.
const defaultFirstPort = 4273;
const defaultFirstApiPort = 8888;

/** The production-mode server scripts/regression/acceptance-local-server.ts starts to verify the acceptance suite. */
export const acceptanceLocalPort = 4297;

// Ports other tools on this Mac use. A slot on the live beta's port would answer the S24 through adb reverse.
const reservedPortRanges: ReadonlyArray<{ first: number; last: number; owner: string }> = [
  { first: 4180, last: 4182, owner: 'npm run beta:local and the local beta ports' },
  {
    first: defaultAppApiPort,
    last: defaultAppApiPort,
    owner: 'the live beta the S24 reaches over adb reverse',
  },
  { first: 4186, last: 4186, owner: 'playwright.compiled.config.ts' },
  { first: 4191, last: 4194, owner: 'the compiled-beta and regression eval servers' },
  {
    first: acceptanceLocalPort,
    last: acceptanceLocalPort,
    owner: 'scripts/regression/acceptance-local-server.ts',
  },
  { first: 5037, last: 5037, owner: 'the adb server' },
  { first: 5173, last: 5173, owner: 'npm run dev' },
  { first: 5554, last: 5585, owner: 'the Android emulator ports adb scans (emulator-5556)' },
  { first: 8787, last: 8787, owner: 'the development API' },
  { first: 8789, last: 8790, owner: 'the iOS and backup validation servers' },
  {
    first: deviceServerPort,
    last: modelProxyPort,
    owner:
      'npm run test:device: its server, web device, isolated server, offline relay and model proxy',
  },
  { first: 9227, last: 9227, owner: 'the Android WebView DevTools forward' },
];

function positiveInteger(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(raw)) throw new Error(`${name} must be a positive integer.`);
  return Number(raw);
}

export function e2eWorkerCount(): number {
  const count = positiveInteger('SPEELY_E2E_WORKERS', defaultWorkerCount);
  if (count > maximumWorkerCount)
    throw new Error(`SPEELY_E2E_WORKERS must be at most ${maximumWorkerCount}.`);
  return count;
}

/** Checks every slot's port, so a base that puts any slot on a reserved port fails before a server starts. */
function slotPort(name: string, fallback: number, slot: number): number {
  const firstPort = positiveInteger(name, fallback);

  for (let i = 0; i < e2eWorkerCount(); i++) {
    const port = firstPort + i;
    const owner = reservedPortRanges.find(
      range => port >= range.first && port <= range.last,
    )?.owner;

    if (port > highestPort)
      throw new Error(`${name}=${firstPort} puts slot ${i} past port ${highestPort}.`);
    if (owner)
      throw new Error(
        `${name}=${firstPort} puts slot ${i} on port ${port}, which belongs to ${owner}; choose another base.`,
      );
  }

  return firstPort + slot;
}

export function e2eSlotPort(slot: number): number {
  return slotPort('SPEELY_E2E_PORT', defaultFirstPort, slot);
}

export function e2eSlotOrigin(slot: number): string {
  return `http://127.0.0.1:${e2eSlotPort(slot)}`;
}

export function e2eSlotApiPort(slot: number): number {
  return slotPort('SPEELY_E2E_API_PORT', defaultFirstApiPort, slot);
}

/** Some specs send this literal origin header; every slot accepts it. */
export const fixedSpecOrigin = 'http://127.0.0.1:4173';

export function e2eRunDirectory(): string {
  const directory = process.env.SPEELY_E2E_RUN;
  if (!directory)
    throw new Error('SPEELY_E2E_RUN is unset; run the browser suite through playwright.config.ts');
  return directory;
}

export function e2eSlotDatabase(slot: number): string {
  return `${e2eRunDirectory()}/slot-${slot}.sqlite`;
}

/** The runner process loads specs without a worker index; it never runs them. */
export function currentE2eSlot(): number {
  const raw = process.env.TEST_PARALLEL_INDEX;
  if (raw === undefined) return 0;
  const slot = Number(raw);

  if (!Number.isSafeInteger(slot) || slot < 0 || slot >= e2eWorkerCount())
    throw new Error(
      `Worker slot ${raw} has no server; set SPEELY_E2E_WORKERS instead of --workers.`,
    );

  return slot;
}

export function e2eOrigin(): string {
  return e2eSlotOrigin(currentE2eSlot());
}

export function e2eDatabasePath(): string {
  return e2eSlotDatabase(currentE2eSlot());
}
