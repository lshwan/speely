import {expect} from '@playwright/test';
import {z} from 'zod';
import {openTab} from './account-screens';
import type {Device} from './devices';

const accountSummarySchema=z.object({user:z.object({id:z.string()}),groups:z.array(z.object({id:z.string(),ownerId:z.string()}))});

export type AccountSummary=z.infer<typeof accountSummarySchema>;

/** The signed-in web account's id and ledgers, as the app reads them. */
export async function webAccountSummary(device:Device):Promise<AccountSummary>{
  return accountSummarySchema.parse(await (await device.page().request.get('/api/me')).json());
}

export async function createInvite(device:Device):Promise<string>{
  await openTab(device,'함께 쓰기');
  await device.press(device.page().getByRole('button',{name:'초대 코드 만들기',exact:true}));
  const code=device.page().getByRole('textbox',{name:'초대 코드',exact:true}).and(device.page().locator('[readonly]'));
  await expect(code).not.toHaveValue('');
  return code.inputValue();
}

export async function submitInvite(device:Device,token:string):Promise<void>{
  await openTab(device,'함께 쓰기');
  const page=device.page();
  await page.locator('input[name=token]').fill(token);
  await device.press(page.getByRole('button',{name:'함께 쓰기 시작',exact:true}));
}

/** Switch the web device to the ledger another account shares with it, and return that ledger's id. */
export async function selectSharedLedgerOnWeb(device:Device):Promise<string>{
  const summary=await webAccountSummary(device);
  const shared=summary.groups.find(group=>group.ownerId!==summary.user.id);
  if(!shared)throw new Error('the web account has no shared ledger');
  await selectLedgerOnWeb(device,shared.id);
  return shared.id;
}

export async function selectLedgerOnWeb(device:Device,groupId:string):Promise<void>{
  await device.page().getByRole('combobox',{name:'가계부 선택',exact:true}).selectOption(groupId);
}
