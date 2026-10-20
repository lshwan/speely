import type {Locator,Page} from '@playwright/test';
import {tap} from './app';
import type {PhoneSession} from './phone-session';

/** One screen the suite drives: the installed app on the phone, or the web app in the Mac browser. */
export type Device={
  name:'phone'|'web';
  page:()=>Page;
  press:(target:Locator)=>Promise<void>;
};

export function phoneDevice(phone:PhoneSession):Device{
  return {name:'phone',page:()=>phone.page(),press:target=>tap(phone.adb,target)};
}

export function webDevice(page:Page):Device{
  return {name:'web',page:()=>page,press:target=>target.click()};
}
