import {expect} from '@playwright/test';
import {utils,write} from 'xlsx';
import {openTab,signUp,syntheticAccount} from './helpers/account-screens';
import type {Device} from './helpers/devices';
import {csvColumns,csvTable,pasteSource,previewTable,previewedDrafts,registerDrafts,type DraftRow} from './helpers/import-screens';
import {expectDiaryTotal,expectTransactionCount,importDialog,openImport,seoulToday,transactionRow} from './helpers/ledger-screens';
import {test} from './helpers/phone-session';

// Synthetic card tables (pasted CSV, CSV and XLSX files), classification review and import drafts.


const monthPrefix=seoulToday().slice(0,7);

const tableRows:readonly DraftRow[]=[
  {merchant:'표 가져오기 카페',amountWon:4500,date:`${monthPrefix}-01`},
  {merchant:'표 가져오기 마트',amountWon:32000,date:`${monthPrefix}-02`},
  {merchant:'표 가져오기 택시',amountWon:12800,date:`${monthPrefix}-03`},
];
const tableTotalWon=49300;

/** A card-company style workbook: a title row and a blank row above the labels, and an extra column. */
function workbookTable(rows:readonly DraftRow[]):Buffer{
  const sheet=utils.aoa_to_sheet([
    ['시험 카드 이용내역'],
    [],
    ['이용일자','이용가맹점','이용금액','승인번호'],
    ...rows.map((row,index)=>[row.date,row.merchant,row.amountWon,`A${1000+index}`]),
  ]);
  const book=utils.book_new();
  utils.book_append_sheet(book,sheet,'이용내역');
  const bytes:unknown=write(book,{type:'buffer',bookType:'xlsx'});
  if(!Buffer.isBuffer(bytes))throw new Error('xlsx did not write a buffer');
  return bytes;
}

const byMerchant=(left:DraftRow,right:DraftRow)=>left.merchant.localeCompare(right.merchant);

async function expectPreview(device:Device,expected:readonly DraftRow[]):Promise<void>{
  expect((await previewedDrafts(device)).toSorted(byMerchant)).toEqual(expected.toSorted(byMerchant));
}

async function importCsvByHand(device:Device,rows:readonly DraftRow[]):Promise<void>{
  await openImport(device);
  await pasteSource(device,csvTable(rows));
  await previewTable(device,{columns:csvColumns,issuer:'표 카드',jevSuggestions:false});
  await expectPreview(device,rows);
  expect(await registerDrafts(device)).toBe('saved');
}

test('imports a pasted CSV table mapped by hand, and links the same table imported again as duplicates',async({onPhone})=>{
  await signUp(onPhone,syntheticAccount('표 붙여넣기'));
  await importCsvByHand(onPhone,tableRows);
  await expect(onPhone.page().getByRole('status').filter({hasText:'소비를 가져왔어요. 분류 확인함에서 확인하세요.'})).toBeVisible();
  await expectDiaryTotal(onPhone,tableTotalWon);
  await expectTransactionCount(onPhone,3);

  await importCsvByHand(onPhone,tableRows);
  await expect(onPhone.page().getByRole('status').filter({hasText:'새 소비 0건을 등록하고 중복 3건은 기존 기록에 연결했어요.'})).toBeVisible();
  await expectDiaryTotal(onPhone,tableTotalWon);
  await expectTransactionCount(onPhone,3);
});

test('reads XLSX and CSV files chosen on the phone',async({onPhone})=>{
  await signUp(onPhone,syntheticAccount('파일 가져오기'));
  const xlsxRows=tableRows.slice(0,2);
  const csvRows=tableRows.slice(2);

  const dialog=await openImport(onPhone);
  await dialog.locator('input[type=file]').setInputFiles({name:'synthetic-card.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:workbookTable(xlsxRows)});
  await expect(dialog.getByRole('combobox',{name:'열 제목이 있는 행',exact:true})).toHaveValue('2');
  await previewTable(onPhone,{columns:csvColumns,issuer:'엑셀 카드',jevSuggestions:false});
  await expectPreview(onPhone,xlsxRows);
  expect(await registerDrafts(onPhone)).toBe('saved');

  const csvDialog=await openImport(onPhone);
  await csvDialog.locator('input[type=file]').setInputFiles({name:'synthetic-card.csv',mimeType:'text/csv',buffer:Buffer.from(csvTable(csvRows))});
  await expect(csvDialog.getByRole('textbox',{name:'카드 사용 원문',exact:true})).toHaveValue(csvTable(csvRows));
  await previewTable(onPhone,{columns:csvColumns,issuer:'CSV 카드',jevSuggestions:false});
  await expectPreview(onPhone,csvRows);
  expect(await registerDrafts(onPhone)).toBe('saved');

  await expectDiaryTotal(onPhone,tableTotalWon);
  await expectTransactionCount(onPhone,3);
});

test('offers a long CSV file in parts that each keep the header, and imports the chosen part exactly',async({onPhone})=>{
  await signUp(onPhone,syntheticAccount('긴 표 묶음'));
  // Long merchant names push the file past the 12,000 characters one import takes.
  const longRows:readonly DraftRow[]=Array.from({length:250},(_,index)=>({merchant:`묶음 가게 ${'가'.repeat(40)} ${index+1}`,amountWon:1000+index,date:seoulToday()}));
  const lastPart=longRows.slice(200);
  const dialog=await openImport(onPhone);
  await dialog.locator('input[type=file]').setInputFiles({name:'synthetic-long.csv',mimeType:'text/csv',buffer:Buffer.from(csvTable(longRows))});

  const parts=dialog.getByRole('combobox',{name:'가져올 묶음',exact:true});
  await expect(parts.locator('option')).toHaveCount(3);
  await expect(dialog.getByRole('textbox',{name:'카드 사용 원문',exact:true})).toHaveValue(csvTable(longRows.slice(0,100)));
  await parts.selectOption('2');
  await expect(dialog.getByRole('textbox',{name:'카드 사용 원문',exact:true})).toHaveValue(csvTable(lastPart));

  await previewTable(onPhone,{columns:csvColumns,issuer:'묶음 카드',jevSuggestions:false});
  await expectPreview(onPhone,lastPart);
  expect(await registerDrafts(onPhone)).toBe('saved');
  await expectDiaryTotal(onPhone,61225);
  await expectTransactionCount(onPhone,lastPart.length);
});

test('holds imported rows for review, then confirms one changed category and the rest together',async({onPhone})=>{
  await signUp(onPhone,syntheticAccount('분류 확인'));
  await importCsvByHand(onPhone,tableRows);
  const page=onPhone.page();

  await openTab(onPhone,'분류 확인');
  await expect(page.getByRole('heading',{name:'확인할 내역 3건',exact:true})).toBeVisible();
  await page.getByRole('combobox',{name:'표 가져오기 택시 분류',exact:true}).selectOption('교통');
  await onPhone.press(page.getByRole('button',{name:'표 가져오기 택시 확인',exact:true}));
  await expect(page.getByRole('status').filter({hasText:'분류를 확인했어요.'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'확인할 내역 2건',exact:true})).toBeVisible();

  await onPhone.press(page.getByRole('button',{name:'제안대로 모두 확인',exact:true}));
  await expect(page.getByRole('status').filter({hasText:'분류를 모두 확인했어요.'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'모두 확인했어요',exact:true})).toBeVisible();

  await openTab(onPhone,'소비 내역');
  await expect(transactionRow(page,'표 가져오기 택시').locator('.category-tag')).toHaveText('교통');
  await expect(page.locator('.category-tag').filter({hasText:'확인 전'})).toHaveCount(0);
});

test('keeps an encrypted import draft across an app restart and deletes it on request',async({onPhone,phone})=>{
  await signUp(onPhone,syntheticAccount('가져오기 초안'));
  const source=csvTable(tableRows);
  const dialog=await openImport(onPhone);
  await pasteSource(onPhone,source);
  await onPhone.press(dialog.getByRole('button',{name:'원문과 확인 내역 보관',exact:true}));
  await expect(dialog.getByRole('status').filter({hasText:'원문과 확인 내역을 이 기기에 암호화해 보관했어요.'})).toBeVisible();

  await phone.relaunch();
  const resumed=await openImport(onPhone);
  await onPhone.press(resumed.getByRole('button',{name:'가져오기 초안 이어 쓰기',exact:true}));
  await expect(resumed.getByRole('textbox',{name:'카드 사용 원문',exact:true})).toHaveValue(source);
  await onPhone.press(resumed.getByRole('button',{name:'가져오기 초안 삭제',exact:true}));
  await expect(resumed.getByRole('status').filter({hasText:'기기의 가져오기 초안을 삭제했어요.'})).toBeVisible();

  await phone.relaunch();
  await openImport(onPhone);
  await expect(importDialog(onPhone.page()).getByRole('button',{name:'가져오기 초안 이어 쓰기',exact:true})).toHaveCount(0);
  await onPhone.press(importDialog(onPhone.page()).getByRole('button',{name:'가져오기 닫기',exact:true}));
});
