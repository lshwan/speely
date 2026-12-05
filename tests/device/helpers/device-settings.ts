import { basename, dirname, resolve } from 'node:path';

export const deviceServerPort = 8791;

/** Every server a device run starts logs at debug, so a failing test's records explain it. */
export const deviceServerLogLevel = 'debug';

// The Mac browser is the second device; it reaches deviceServerPort through this Vite server's /api proxy.
export const deviceWebPort = 8792;
export const deviceWebOrigin = `http://127.0.0.1:${deviceWebPort}`;

// A keyless server a spec starts on a ledger of its own: the real statements', or a restored backup's.
// tests/e2e/helpers/e2e-servers.ts reserves 8791-8795.
export const isolatedServerPort = 8793;

// The offline spec's relay to deviceServerPort, which it cuts to take the phone offline while the web device stays connected.
export const offlineRelayPort = 8794;

// The on-device design spec's recording proxy to deviceServerPort, which can cut the model download once.
export const modelProxyPort = 8795;

/** Every host port this suite may map the app's API port to; a mapping left on one of them is a killed run's. */
export const deviceSuitePorts: ReadonlyArray<number> = Object.freeze([
  deviceServerPort,
  isolatedServerPort,
  offlineRelayPort,
  modelProxyPort,
]);

// Mail links point at this origin; the suite opens them on the web device instead.
export const mailLinkOrigin = 'https://speely.example.test';

// The USB beta APK has http://127.0.0.1:4183 built in; adb reverse decides which host server answers it.
export const defaultAppApiPort = 4183;

/** The API origin an app must have built in for adb reverse on appApiPort to reach the suite's servers. */
export function appApiOrigin(appApiPort: number): string {
  return `http://127.0.0.1:${appApiPort}`;
}

// The origin the installed Android app sends; the test servers accept it alongside the web device's.
export const androidAppOrigin = 'https://localhost';

// Private card statements stay outside Git; this directory is ignored.
export const defaultStatementsDirectory = '.orca/drops';

// Teardown deletes the run's ledger, so only a file of this shape in this directory is ever accepted.
export const deviceLedgerDirectory = '.cache/device-e2e';
const deviceLedgerName = /^device-\d+\.sqlite$/;
// The run's ledger plus the files derived from it (statements ledger, captured mail, a backup and its restore, server logs), with SQLite's side files.
const deviceRunFileName = /^device-(\d+)(-[a-z]+)?\.(sqlite(-wal|-shm)?|speely|jsonl)$/;

/** Files a spec derives from the run's ledger; teardown erases them with it. */
export type DeviceRunFile =
  'statements' | 'mail' | 'backup' | 'restored' | 'serverLog' | 'isolatedServerLog';

/** Values the config parses from the environment and hands to global setup and specs. */
export type DeviceRunSettings = {
  adbPath: string;
  appApiPort: number;
  statementsDirectory: string;
  databasePath: string;
};

export function isDeviceLedgerPath(path: string): boolean {
  return (
    dirname(resolve(path)) === resolve(deviceLedgerDirectory) &&
    deviceLedgerName.test(basename(path))
  );
}

/** The run id a device-e2e file belongs to, or undefined for any other file. */
export function deviceRunId(fileName: string): string | undefined {
  return deviceRunFileName.exec(fileName)?.[1];
}

const deviceRunFileSuffix: Readonly<Record<DeviceRunFile, string>> = Object.freeze({
  statements: '-statements.sqlite',
  mail: '-mail.jsonl',
  backup: '-backup.speely',
  restored: '-restored.sqlite',
  serverLog: '-server.jsonl',
  isolatedServerLog: '-isolated.jsonl',
});

/** The run's ledgers: the suite server's, and the ones its isolated servers use. */
export function runLedgerPaths(databasePath: string): ReadonlyArray<string> {
  return [
    databasePath,
    deviceRunFilePath(databasePath, 'statements'),
    deviceRunFilePath(databasePath, 'restored'),
  ];
}

/** The log files of the run's servers: the suite server's and the isolated servers' a spec starts. */
export function deviceServerLogPaths(databasePath: string): ReadonlyArray<string> {
  return [
    deviceRunFilePath(databasePath, 'serverLog'),
    deviceRunFilePath(databasePath, 'isolatedServerLog'),
  ];
}

export function deviceRunFilePath(databasePath: string, file: DeviceRunFile): string {
  return databasePath.replace(/\.sqlite$/, deviceRunFileSuffix[file]);
}

export function deviceRunSettings(metadata: Record<string, unknown>): DeviceRunSettings {
  const { adbPath, appApiPort, statementsDirectory, databasePath } = metadata;
  if (
    typeof adbPath !== 'string' ||
    typeof appApiPort !== 'number' ||
    typeof statementsDirectory !== 'string' ||
    typeof databasePath !== 'string'
  )
    throw new Error('Run device specs through playwright.device.config.ts');

  if (!isDeviceLedgerPath(databasePath))
    throw new Error(
      `The device test ledger must be ${deviceLedgerDirectory}/device-<digits>.sqlite`,
    );

  return { adbPath, appApiPort, statementsDirectory, databasePath };
}
