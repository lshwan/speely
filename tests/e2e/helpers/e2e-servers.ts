// The browser suite's web and API ports; CI moves them off the defaults local runs use.
const defaultPort=4173;
const defaultApiPort=8788;

function positiveInteger(name:string,fallback:number):number{
  const raw=process.env[name];
  if(raw===undefined)return fallback;
  if(!/^[1-9]\d*$/.test(raw))throw new Error(`${name} must be a positive integer.`);
  return Number(raw);
}

export function e2ePort():number{
  return positiveInteger('SPEELY_E2E_PORT',defaultPort);
}

export function e2eApiPort():number{
  return positiveInteger('SPEELY_E2E_API_PORT',defaultApiPort);
}

export function e2eOrigin():string{
  return `http://127.0.0.1:${e2ePort()}`;
}

/** Some specs send this literal origin header; the API accepts it whatever port it serves. */
export const fixedSpecOrigin=`http://127.0.0.1:${defaultPort}`;
