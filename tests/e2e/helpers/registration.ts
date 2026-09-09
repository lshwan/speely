import {test,expect,type Page} from '@playwright/test';
// Synthetic accounts share one test-server IP. Do not disable server limits.
export async function submitRegistration(page:Page){
  for(let attempt=0;attempt<3;attempt++){
    const received=page.waitForResponse(response=>response.url().endsWith('/api/auth/register')&&response.request().method()==='POST');
    await page.getByRole('button',{name:'내 가계부 만들기',exact:true}).click();
    const response=await received;
    if(response.status()!==429){expect(response.status()).toBe(200);return;}
    const header=response.headers()['retry-after'];
    const seconds=Number(header);
    if(!header||!Number.isFinite(seconds)||seconds<0||seconds>60)throw new Error('Unexpected registration retry header');
    test.info().setTimeout(test.info().timeout+(seconds+1)*1000);
    await new Promise(resolve=>setTimeout(resolve,(seconds+1)*1000));
  }
  throw new Error('Synthetic registration rate limit did not clear');
}
