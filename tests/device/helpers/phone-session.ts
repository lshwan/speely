import {test as base,type AndroidDevice,type Page} from '@playwright/test';
import {admittedDeviceAdb,type DeviceAdb} from './adb';
import {connectDevice,relaunchApp} from './app';
import {deviceRunSettings,type DeviceRunSettings} from './device-settings';
import {loadStatements,type StatementFile} from './statements';

/** The admitted phone for one worker: the app page it currently shows and the app errors seen since the last check. */
export type PhoneSession={
  adb:DeviceAdb;
  settings:DeviceRunSettings;
  statements:readonly StatementFile[];
  page:()=>Page;
  relaunch:()=>Promise<Page>;
  takePageErrors:()=>string[];
};

function watchErrors(target:Page,pageErrors:string[]):void{
  target.on('pageerror',error=>pageErrors.push(String(error)));

  // Chromium reports expected HTTP failures (a signed-out 401) as console errors; only app errors count.
  target.on('console',message=>{
    if(message.type()==='error'&&!message.text().startsWith('Failed to load resource'))pageErrors.push(message.text());
  });
}

async function openPhoneSession(adb:DeviceAdb,device:AndroidDevice,settings:DeviceRunSettings):Promise<PhoneSession>{
  const statements=await loadStatements(settings.statementsDirectory);
  const pageErrors:string[]=[];

  const launch=async()=>{
    const launched=await relaunchApp(adb,device);
    watchErrors(launched,pageErrors);
    return launched;
  };

  let current=await launch();
  return {
    adb,
    settings,
    statements,
    page:()=>current,
    relaunch:async()=>{
      current=await launch();
      return current;
    },
    takePageErrors:()=>pageErrors.splice(0),
  };
}

/** One phone connection per worker; a worker restarted after a failure reconnects to the same signed-in app. */
export const test=base.extend<Record<never,never>,{phone:PhoneSession}>({
  phone:[async({playwright},provideSession,workerInfo)=>{
    const settings=deviceRunSettings(workerInfo.config.metadata);
    const adb=admittedDeviceAdb(settings.adbPath);
    const device=await connectDevice(playwright._android,adb.serial);
    try{
      await provideSession(await openPhoneSession(adb,device,settings));
    }finally{
      await device.close();
    }
  },{scope:'worker'}],
});
