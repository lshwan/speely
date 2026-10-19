import {basename,dirname,resolve} from 'node:path';

export const deviceServerPort=8791;

// The USB beta APK has http://127.0.0.1:4183 built in; adb reverse decides which host server answers it.
export const defaultAppApiPort=4183;

// Private card statements stay outside Git; this directory is ignored.
export const defaultStatementsDirectory='.orca/drops';

// Teardown deletes the run's ledger, so only a file of this shape in this directory is ever accepted.
export const deviceLedgerDirectory='.cache/device-e2e';
const deviceLedgerName=/^device-\d+\.sqlite$/;

/** Values the config parses from the environment and hands to global setup and specs. */
export type DeviceRunSettings={adbPath:string;appApiPort:number;statementsDirectory:string;databasePath:string};

export function isDeviceLedgerPath(path:string):boolean{
  return dirname(resolve(path))===resolve(deviceLedgerDirectory)&&deviceLedgerName.test(basename(path));
}

export function deviceRunSettings(metadata:Record<string,unknown>):DeviceRunSettings{
  const {adbPath,appApiPort,statementsDirectory,databasePath}=metadata;
  if(typeof adbPath!=='string'||typeof appApiPort!=='number'||typeof statementsDirectory!=='string'||typeof databasePath!=='string')
    throw new Error('Run device specs through playwright.device.config.ts');

  if(!isDeviceLedgerPath(databasePath))throw new Error(`The device test ledger must be ${deviceLedgerDirectory}/device-<digits>.sqlite`);

  return {adbPath,appApiPort,statementsDirectory,databasePath};
}
