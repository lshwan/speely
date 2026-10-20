import {expect} from '@playwright/test';
import {openTab,signUp,syntheticAccount} from './helpers/account-screens';
import type {Device} from './helpers/devices';
import {csvColumns,csvTable,pasteSource,previewTable,registerDrafts,requestTablePreview,tableReview,type DraftRow} from './helpers/import-screens';
import {importDialog,openImport,seoulToday,transactionRow} from './helpers/ledger-screens';
import {test} from './helpers/phone-session';
import {jevMerchantsToday,spendJevQuota} from './helpers/test-ledger';

// Jev category suggestions through the suite server, which holds the real key. Synthetic merchants only.

const date=seoulToday();

// Well-known chains whose category is not in doubt, so a wrong answer is a real regression.
const knownMerchants:ReadonlyArray<DraftRow&{category:string}>=[
  {merchant:'스타벅스 강남역점',amountWon:5600,date,category:'카페'},
  {merchant:'카카오T 택시',amountWon:13400,date,category:'교통'},
  {merchant:'CGV 용산아이파크몰',amountWon:15000,date,category:'문화'},
];

// The per-account daily limit in server/model/jev-category.ts.
const jevDailyMerchantLimit=500;

async function previewCategories(device:Device):Promise<Record<string,string>>{
  const categories=await importDialog(device.page()).locator('.draft').evaluateAll(rows=>rows.map(row=>[
    row.querySelector<HTMLInputElement>('label input:not([type])')?.value??'',
    row.querySelector<HTMLSelectElement>('select[aria-label="카테고리"]')?.value??'',
  ]));
  return Object.fromEntries(categories);
}

const expectedCategories=Object.fromEntries(knownMerchants.map(row=>[row.merchant,row.category]));

test.beforeEach(()=>{
  if(!process.env.TYPESAFE_API_KEY)throw new Error('jev.spec.ts runs Jev for real: start npm run test:device with TYPESAFE_API_KEY in the environment');
});

test('suggests categories for a previewed table through the backend, and they wait in review',async({onPhone,phone})=>{
  const account=syntheticAccount('Jev 표 분류');
  await signUp(onPhone,account);
  await openImport(onPhone);
  await pasteSource(onPhone,csvTable(knownMerchants));
  await previewTable(onPhone,{columns:csvColumns,issuer:'Jev 카드',jevSuggestions:true});
  expect(await previewCategories(onPhone)).toEqual(expectedCategories);
  expect(jevMerchantsToday(phone.settings.databasePath,account.email)).toBe(knownMerchants.length);
  expect(await registerDrafts(onPhone)).toBe('saved');

  await openTab(onPhone,'분류 확인');
  await expect(onPhone.page().getByRole('heading',{name:`확인할 내역 ${knownMerchants.length}건`,exact:true})).toBeVisible();
  for(const row of knownMerchants)
    await expect(onPhone.page().getByRole('combobox',{name:`${row.merchant} 분류`,exact:true})).toHaveValue(row.category);
});

test('asks Jev again for a preview that started without suggestions',async({onPhone})=>{
  await signUp(onPhone,syntheticAccount('Jev 다시 제안'));
  const dialog=await openImport(onPhone);
  await pasteSource(onPhone,csvTable(knownMerchants));
  await previewTable(onPhone,{columns:csvColumns,issuer:'Jev 카드',jevSuggestions:false});
  expect(Object.values(await previewCategories(onPhone))).toEqual(knownMerchants.map(()=>'기타'));

  await onPhone.press(dialog.getByRole('button',{name:'Jev로 분류 다시 제안',exact:true}));
  await expect.poll(()=>previewCategories(onPhone),{timeout:60000}).toEqual(expectedCategories);
  await onPhone.press(dialog.getByRole('button',{name:'가져오기 닫기',exact:true}));
});

test('stops a running suggestion on request and keeps the selected rows',async({onPhone})=>{
  await signUp(onPhone,syntheticAccount('Jev 중지'));
  // Enough merchants that the first batch of ten is still with Jev when the stop is pressed.
  const rows=Array.from({length:12},(_,index)=>({merchant:`중지 시험 가게 ${index+1}호점`,amountWon:1000+index,date}));
  await openImport(onPhone);
  await pasteSource(onPhone,csvTable(rows));
  await requestTablePreview(onPhone,{columns:csvColumns,issuer:'Jev 카드',jevSuggestions:true});

  const review=tableReview(onPhone);
  await onPhone.press(review.getByRole('button',{name:'분류 제안 중지',exact:true}));
  await expect(review.getByRole('status')).toHaveText('분류 제안을 중지했어요. 선택한 내역은 유지됩니다.',{timeout:60000});
  await expect(importDialog(onPhone.page()).locator('.draft')).toHaveCount(0);
  await expect(review.getByText(`${rows.length}개 선택 · 0개 제외`,{exact:true})).toBeVisible();
  await onPhone.press(importDialog(onPhone.page()).getByRole('button',{name:'가져오기 닫기',exact:true}));
});

test('refuses suggestions past the daily quota, and the import goes on without them',async({onPhone,phone})=>{
  const account=syntheticAccount('Jev 한도');
  await signUp(onPhone,account);
  spendJevQuota(phone.settings.databasePath,{email:account.email,merchants:jevDailyMerchantLimit-1});

  await openImport(onPhone);
  await pasteSource(onPhone,csvTable(knownMerchants));
  await requestTablePreview(onPhone,{columns:csvColumns,issuer:'Jev 카드',jevSuggestions:true});
  const review=tableReview(onPhone);
  await expect(review.getByRole('status')).toHaveText('오늘의 자동 분류 한도에 도달했어요. 직접 분류하거나 내일 다시 시도하세요.',{timeout:60000});
  expect(jevMerchantsToday(phone.settings.databasePath,account.email)).toBe(jevDailyMerchantLimit-1);

  await previewTable(onPhone,{columns:csvColumns,issuer:'Jev 카드',jevSuggestions:false});
  expect(await registerDrafts(onPhone)).toBe('saved');
  await openTab(onPhone,'소비 내역');
  for(const row of knownMerchants)await expect(transactionRow(onPhone.page(),row.merchant)).toBeVisible();
});
