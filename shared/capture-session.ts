// Authentication failure is not proof of deletion. Suspend new collection only;
// preserve encrypted drafts/inbox until ownership or deletion is established.
export async function checkCaptureSession(options:{
  ownerId:string;
  currentUser:()=>Promise<string>;
  suspend:(ownerId:string)=>Promise<void>;
  active:()=>boolean;
}):Promise<'valid'|'suspended'|'unavailable'|'stale'>{
  let valid:boolean;
  try{valid=(await options.currentUser())===options.ownerId;}
  catch(error){
    if(!options.active())return 'stale';
    if(!error||typeof error!=='object'||!('status' in error)||error.status!==401)return 'unavailable';
    valid=false;
  }
  if(!options.active())return 'stale';
  if(valid)return 'valid';
  await options.suspend(options.ownerId);
  return options.active()?'suspended':'stale';
}
