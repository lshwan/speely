import {expect,type AndroidDevice,type AndroidWebView} from '@playwright/test';
// webView({pkg}) can return the old cached view between process death and the
// next discovery event. Match the live process, and tolerate only pidof's
// normal 'not running yet' result while the new process is being created.
export async function androidCurrentPage(device:AndroidDevice,readPid:()=>Promise<{stdout:string}>){
  let view:AndroidWebView|undefined;
  await expect.poll(async()=>{
    let result;
    try{result=await readPid();}
    catch(error){if(error&&typeof error==='object'&&'code' in error&&error.code===1)return false;throw error;}
    const pid=Number(result.stdout.trim());
    if(!Number.isInteger(pid)||pid<=0)return false;
    view=device.webViews().find(item=>item.pkg()==='app.speely.diary'&&item.pid()===pid);
    return !!view;
  },{timeout:30000}).toBe(true);
  return view!.page();
}
