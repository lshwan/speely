export function e2eDatabasePath():string{
  const path=process.env.SPEELY_E2E_DB;
  if(!path)throw new Error('SPEELY_E2E_DB is unset; run the browser suite through playwright.config.ts');
  return path;
}
