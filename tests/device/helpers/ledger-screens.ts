import {expect,type Locator,type Page} from '@playwright/test';
import {openTab} from './account-screens';
import type {Device} from './devices';

/** A manual record as a person types it; amounts are integer won. */
export type ManualRecord={
  merchant:string;
  issuer:string;
  amountWon:number;
  date?:string;
  category?:string;
  // The refund's original purchase, by merchant; leaving it out records a purchase.
  refundOfMerchant?:string;
};

const saveTimeoutMs=30000;

/** How the app writes an amount: 12,300원. */
export function wonText(amountWon:number):string{
  return `${amountWon.toLocaleString('ko-KR')}원`;
}

/** The Seoul calendar date, which the app uses for "today" and this month's totals. */
export function seoulToday():string{
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul'}).format(new Date());
}

export function importDialog(page:Page):Locator{
  return page.getByRole('dialog');
}

/** Close a success banner so the next action's banner is not mistaken for this one. */
export async function dismissNotice(device:Device):Promise<void>{
  const close=device.page().getByRole('button',{name:'알림 닫기',exact:true});
  if(await close.isVisible())await device.press(close);
}

export async function openImport(device:Device):Promise<Locator>{
  await dismissNotice(device);
  await device.press(device.page().getByRole('button',{name:'소비 가져오기',exact:true}).first());
  const dialog=importDialog(device.page());
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Fill the manual form in an open import dialog, without saving. */
export async function fillManualRecord(device:Device,record:ManualRecord):Promise<void>{
  const dialog=importDialog(device.page());
  await device.press(dialog.getByRole('button',{name:'직접 기록',exact:true}));
  await dialog.getByLabel('어디에서',{exact:true}).fill(record.merchant);
  await dialog.getByLabel('카드·결제 수단',{exact:true}).fill(record.issuer);
  await dialog.getByLabel('금액',{exact:true}).fill(String(record.amountWon));
  if(record.date)await dialog.getByLabel('날짜',{exact:true}).fill(record.date);

  if(record.refundOfMerchant){
    await dialog.getByRole('combobox',{name:'거래 종류',exact:true}).selectOption('refund');
    const original=dialog.getByRole('combobox',{name:'원 결제 연결',exact:true});
    const value=await original.locator('option').filter({hasText:` · ${record.refundOfMerchant} · `}).getAttribute('value');
    if(!value)throw new Error(`no purchase ${record.refundOfMerchant} to link the refund to`);
    await original.selectOption(value);
  }
  else if(record.category)await dialog.getByRole('combobox',{name:'카테고리',exact:true}).selectOption({label:record.category});
}

/** Save a manual record and wait for the app to confirm it. */
export async function recordManually(device:Device,record:ManualRecord):Promise<void>{
  const dialog=await openImport(device);
  await fillManualRecord(device,record);
  await device.press(dialog.getByRole('button',{name:'기록 저장',exact:true}));
  await expect(dialog).toBeHidden({timeout:saveTimeoutMs});
  await expect(device.page().getByRole('status').filter({hasText:'소비를 가져왔어요.'})).toBeVisible();
}

export async function expectDiaryTotal(device:Device,amountWon:number):Promise<void>{
  await openTab(device,'나의 다이어리');
  await expect(device.page().locator('.big-money').first()).toHaveText(wonText(amountWon));
}

export async function expectTransactionCount(device:Device,count:number):Promise<void>{
  await openTab(device,'소비 내역');
  await expect(device.page().getByRole('heading',{name:`모든 소비 ${count}건`,exact:true})).toBeVisible();
}

/** One row of the 소비 내역 or 분류 확인 list. */
export function transactionRow(page:Page,merchant:string):Locator{
  return page.locator('.transaction').filter({has:page.getByText(merchant,{exact:true})});
}
