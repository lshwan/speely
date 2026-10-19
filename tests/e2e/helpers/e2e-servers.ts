// Each Playwright worker owns one server slot: its own web and API ports,
// database and per-IP rate-limit budget. playwright.config.ts starts them.
const defaultWorkerCount=4;
const defaultFirstPort=4173;
const defaultFirstApiPort=8788;
// Keeps the default web ports below the live local beta on 4183.
const maximumWorkerCount=8;

function positiveInteger(name:string,fallback:number):number{
  const raw=process.env[name];
  if(raw===undefined)return fallback;
  if(!/^[1-9]\d*$/.test(raw))throw new Error(`${name} must be a positive integer.`);
  return Number(raw);
}

export function e2eWorkerCount():number{
  const count=positiveInteger('SPEELY_E2E_WORKERS',defaultWorkerCount);
  if(count>maximumWorkerCount)throw new Error(`SPEELY_E2E_WORKERS must be at most ${maximumWorkerCount}.`);
  return count;
}

export function e2eSlotPort(slot:number):number{
  return positiveInteger('SPEELY_E2E_PORT',defaultFirstPort)+slot;
}

export function e2eSlotOrigin(slot:number):string{
  return `http://127.0.0.1:${e2eSlotPort(slot)}`;
}

export function e2eSlotApiPort(slot:number):number{
  return positiveInteger('SPEELY_E2E_API_PORT',defaultFirstApiPort)+slot;
}

/** Some specs send this literal origin header; every slot accepts it. */
export const fixedSpecOrigin=`http://127.0.0.1:${defaultFirstPort}`;

export function e2eRunDirectory():string{
  const directory=process.env.SPEELY_E2E_RUN;
  if(!directory)throw new Error('SPEELY_E2E_RUN is unset; run the browser suite through playwright.config.ts');
  return directory;
}

export function e2eSlotDatabase(slot:number):string{
  return `${e2eRunDirectory()}/slot-${slot}.sqlite`;
}

/** The runner process loads specs without a worker index; it never runs them. */
export function currentE2eSlot():number{
  const raw=process.env.TEST_PARALLEL_INDEX;
  if(raw===undefined)return 0;
  const slot=Number(raw);

  if(!Number.isSafeInteger(slot)||slot<0||slot>=e2eWorkerCount())
    throw new Error(`Worker slot ${raw} has no server; set SPEELY_E2E_WORKERS instead of --workers.`);

  return slot;
}

export function e2eOrigin():string{
  return e2eSlotOrigin(currentE2eSlot());
}

export function e2eDatabasePath():string{
  return e2eSlotDatabase(currentE2eSlot());
}
