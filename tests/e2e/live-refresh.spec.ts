import {test,expect,type Page,type Request} from '@playwright/test';
import {submitRegistration} from './helpers/registration';
import {e2eOrigin} from './helpers/e2e-servers';

const pollIntervalMs=30_000;

const pastVisibleAgainQuietMs=3_000;

async function record(page:Page,merchant:string,amount:string){
  await page.getByRole('button',{name:'소비 가져오기',exact:true}).first().click();
  await page.getByRole('button',{name:'직접 기록',exact:true}).click();
  await page.getByLabel('어디에서',{exact:true}).fill(merchant);
  await page.getByLabel('카드·결제 수단',{exact:true}).fill('삼성');
  await page.getByLabel('금액',{exact:true}).fill(amount);
  await page.getByRole('button',{name:'기록 저장',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

const isTransactionsRead=(request:Request)=>request.method()==='GET'&&/\/api\/groups\/[^/]+\/transactions$/.test(request.url());

/** Headless tabs never hide; report the state the way a backgrounded tab or app would. */
async function showAs(page:Page,state:'visible'|'hidden'){
  await page.evaluate(visibility=>{
    Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>visibility});
    document.dispatchEvent(new Event('visibilitychange'));
  },state);
}

test('the other device shows new spending when visible again and while open, keeping its unsaved diary edits',async({page,browser})=>{
  await page.goto('/');
  await page.getByLabel('이름',{exact:true}).fill('실시간 동기화 시험');
  await page.getByLabel('이메일',{exact:true}).fill(`live-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호',{exact:true}).fill('test-password-123!');
  await submitRegistration(page);
  await expect(page.locator('.big-money')).toHaveText('0원');

  const otherContext=await browser.newContext({baseURL:e2eOrigin(),viewport:page.viewportSize()??undefined});

  try{
    await otherContext.addCookies(await page.context().cookies());
    const other=await otherContext.newPage();
    await other.clock.install();
    await other.goto('/');
    await expect(other.locator('.big-money')).toHaveText('0원');

    await other.getByRole('button',{name:'다이어리 꾸미기',exact:true}).click();
    await other.getByRole('combobox',{name:'테마',exact:true}).selectOption('sage');
    await showAs(other,'hidden');

    await record(page,'LIVE SYNC CAFE','4000');
    await expect(page.locator('.big-money')).toHaveText('4,000원');

    // Polling stopped while hidden and restarts 30 s after showing, so this read can only be the visible-again refresh.
    const visibleAgainRead=other.waitForRequest(isTransactionsRead,{timeout:10_000});
    await other.clock.fastForward(pastVisibleAgainQuietMs);
    await showAs(other,'visible');
    await visibleAgainRead;
    await expect(other.locator('.big-money')).toHaveText('4,000원');
    await expect(other.locator('.app')).toHaveClass(/theme-sage/);
    await expect(other.getByRole('button',{name:'변경 저장',exact:true})).toBeVisible();

    await record(page,'LIVE SYNC BAKERY','2500');
    await other.clock.fastForward(pollIntervalMs);
    await expect(other.locator('.big-money')).toHaveText('6,500원');
    await expect(other.locator('.app')).toHaveClass(/theme-sage/);
  }finally{
    await otherContext.close();
  }
});
