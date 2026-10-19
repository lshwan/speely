import {readdir,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import type {FullConfig} from '@playwright/test';
import {assertCaptureIdle,assertPhysicalHardware,physicalDeviceSerial,redirectApi} from '../../../scripts/device/android/physical-device';
import {deviceAdb,listAdbDevices} from './adb';
import {deviceRunSettings,deviceServerPort} from './device-settings';

/** A run killed before teardown leaves its ledger, which holds real statement rows; clear any such leftovers. */
async function eraseStaleLedgers(currentDatabasePath:string):Promise<void>{
  const directory=dirname(currentDatabasePath);
  const current=resolve(currentDatabasePath);
  for(const name of await readdir(directory)){
    const path=resolve(join(directory,name));
    if(/^device-\d+\.sqlite(-wal|-shm)?$/.test(name)&&!path.startsWith(current))await rm(path,{force:true});
  }
}

/** Admit one physical phone and point its app at the test server; teardown restores the mapping and erases the run's ledger. */
export default async function globalSetup(config:FullConfig):Promise<()=>Promise<void>>{
  const settings=deviceRunSettings(config.metadata);
  await eraseStaleLedgers(settings.databasePath);

  const serial=physicalDeviceSerial(await listAdbDevices(settings.adbPath),process.env.SPEELY_PHYSICAL_SERIAL);
  const adb=deviceAdb(settings.adbPath,serial);
  await assertPhysicalHardware(adb.run);
  await assertCaptureIdle(adb.run);

  const redirect=await redirectApi(adb.run,{devicePort:settings.appApiPort,serverPort:deviceServerPort});
  process.env.SPEELY_PHYSICAL_SERIAL=serial;
  return async()=>{
    try{
      await redirect.restore();
    }
    finally{
      // The run imports real statements; do not leave their rows in a stray ledger file.
      for(const suffix of ['','-wal','-shm'])await rm(`${settings.databasePath}${suffix}`,{force:true});
    }
  };
}
