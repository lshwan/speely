import {expect} from '@playwright/test';
import {openSettings,openTab,signIn,signUp,syntheticAccount} from './helpers/account-screens';
import type {Device} from './helpers/devices';
import {csvColumns,csvTable,pasteSource,previewTable,registerDrafts} from './helpers/import-screens';
import {expectDiaryTotal,openImport,recordManually,seoulToday,transactionRow,wonText} from './helpers/ledger-screens';
import {test} from './helpers/phone-session';
import {seedPatternDonors} from './helpers/test-ledger';

// Shared categories, personal classification rules and the pattern-improvement consent, set on the phone.

function settingsPanel(device:Device,heading:string){
  const page=device.page();
  return page.locator('section').filter({has:page.getByRole('heading',{name:heading,exact:true})});
}

test('adds, renames, archives and restores a shared category, and both devices show it by name',async({onPhone,onWeb})=>{
  const account=syntheticAccount('공통 카테고리');
  await signUp(onPhone,account);
  await openSettings(onPhone);
  const panel=settingsPanel(onPhone,'함께 쓰는 카테고리');
  await panel.getByLabel('카테고리 이름',{exact:true}).fill('아이 간식');
  await panel.getByRole('combobox',{name:'기본 분류',exact:true}).selectOption('식비');
  await onPhone.press(panel.getByRole('button',{name:'공통 카테고리 추가',exact:true}));
  await expect(panel.getByRole('textbox',{name:'아이 간식 이름',exact:true})).toHaveValue('아이 간식');

  await recordManually(onPhone,{merchant:'공통 카테고리 빵집',issuer:'시험카드',amountWon:6400,category:'아이 간식'});
  await openSettings(onPhone);
  await panel.getByRole('textbox',{name:'아이 간식 이름',exact:true}).fill('아이 간식비');
  await onPhone.press(panel.getByRole('button',{name:'이름 저장',exact:true}));
  await expect(panel.getByRole('textbox',{name:'아이 간식비 이름',exact:true})).toBeVisible();

  await openTab(onPhone,'소비 내역');
  await expect(transactionRow(onPhone.page(),'공통 카테고리 빵집').locator('.category-tag')).toHaveText('아이 간식비');
  await expectDiaryTotal(onPhone,6400);
  await expect(onPhone.page().locator('.bars .bar-label').filter({hasText:'아이 간식비'})).toContainText(wonText(6400));

  await openSettings(onPhone);
  await onPhone.press(panel.getByRole('button',{name:'보관',exact:true}));
  await expect(panel.locator('.group-category-row')).toContainText('식비 · 보관됨');
  const dialog=await openImport(onPhone);
  await onPhone.press(dialog.getByRole('button',{name:'직접 기록',exact:true}));
  await expect(dialog.getByRole('combobox',{name:'카테고리',exact:true}).getByRole('option',{name:'아이 간식비 (보관됨)'})).toHaveCount(0);
  await onPhone.press(dialog.getByRole('button',{name:'가져오기 닫기',exact:true}));
  await openTab(onPhone,'소비 내역');
  await expect(transactionRow(onPhone.page(),'공통 카테고리 빵집').locator('.category-tag')).toHaveText('아이 간식비');

  await openSettings(onPhone);
  await onPhone.press(panel.getByRole('button',{name:'다시 사용',exact:true}));
  await expect(panel.locator('.group-category-row')).not.toContainText('보관됨');

  await signIn(onWeb,account);
  await openTab(onWeb,'소비 내역');
  await expect(transactionRow(onWeb.page(),'공통 카테고리 빵집').locator('.category-tag')).toHaveText('아이 간식비');
});

test('a personal rule confirms matching imported rows without review, and deleting it stops it',async({onPhone})=>{
  await signUp(onPhone,syntheticAccount('분류 규칙'));
  await openSettings(onPhone);
  const panel=settingsPanel(onPhone,'나의 분류 규칙');
  await panel.getByLabel('가맹점에 포함된 말',{exact:true}).fill('규칙카페');
  await panel.getByRole('combobox',{name:'분류',exact:true}).selectOption('카페');
  await panel.getByLabel('최대 금액 (선택)',{exact:true}).fill('10000');
  await onPhone.press(panel.getByRole('button',{name:'분류 규칙 추가',exact:true}));
  await expect(panel.locator('.rule-row')).toContainText('규칙카페 → 카페');
  await expect(panel.locator('.rule-row')).toContainText('10,000원 이하');

  const date=seoulToday();
  await openImport(onPhone);
  await pasteSource(onPhone,csvTable([
    {merchant:'규칙카페 강남',amountWon:4500,date},
    {merchant:'규칙카페 대용량',amountWon:12000,date},
    {merchant:'규칙 없는 가게',amountWon:3000,date},
  ]));
  await previewTable(onPhone,{columns:csvColumns,issuer:'규칙 카드',jevSuggestions:false});
  expect(await registerDrafts(onPhone)).toBe('saved');

  // Only the row the rule matches (merchant and at most 10,000원) skips the review.
  await openTab(onPhone,'분류 확인');
  await expect(onPhone.page().getByRole('heading',{name:'확인할 내역 2건',exact:true})).toBeVisible();
  await expect(transactionRow(onPhone.page(),'규칙카페 강남')).toHaveCount(0);
  await openTab(onPhone,'소비 내역');
  await expect(transactionRow(onPhone.page(),'규칙카페 강남').locator('.category-tag')).toHaveText('카페');

  await openSettings(onPhone);
  await onPhone.press(panel.locator('.rule-row').getByRole('button',{name:'삭제',exact:true}));
  await expect(panel.locator('.rule-row')).toHaveCount(0);
  await openImport(onPhone);
  await pasteSource(onPhone,csvTable([{merchant:'규칙카페 역삼',amountWon:5000,date}]));
  await previewTable(onPhone,{columns:csvColumns,issuer:'규칙 카드',jevSuggestions:false});
  expect(await registerDrafts(onPhone)).toBe('saved');
  await openTab(onPhone,'분류 확인');
  await expect(transactionRow(onPhone.page(),'규칙카페 역삼')).toBeVisible();
});

test('turns the pattern-improvement consent on and off, and the choice survives a restart',async({onPhone,phone})=>{
  await signUp(onPhone,syntheticAccount('패턴 동의'));
  // A relaunch replaces the page, so the checkbox is looked up again each time.
  const consent=()=>settingsPanel(onPhone,'소비 패턴 개선 참여').getByLabel('선택적으로 참여하기',{exact:true});
  await openSettings(onPhone);
  await expect(consent()).not.toBeChecked();
  await onPhone.press(consent());
  await expect(onPhone.page().getByRole('status').filter({hasText:'지금부터 확인하는 분류가 개선에 기여해요.'})).toBeVisible();

  await phone.relaunch();
  await openSettings(onPhone);
  await expect(consent()).toBeChecked();
  await onPhone.press(consent());
  await expect(onPhone.page().getByRole('status').filter({hasText:'참여를 철회하고 기존 기여 데이터를 삭제했어요.'})).toBeVisible();
  await expect(consent()).not.toBeChecked();
});

test('suggests the category consenting accounts confirmed for the same amount and time band, and it waits for review',async({onPhone,phone})=>{
  await signUp(onPhone,syntheticAccount('공통 패턴'));
  const purchase={merchant:'공통패턴시험점',amountWon:345600,time:'12:00',category:'카페'};
  // The server's floor: ten agreeing accounts outside the reader's own ledgers.
  seedPatternDonors(phone.settings.databasePath,{donors:10,purchase});

  const dialog=await openImport(onPhone);
  await pasteSource(onPhone,csvTable([{merchant:purchase.merchant,amountWon:purchase.amountWon,date:seoulToday()}]));
  await previewTable(onPhone,{columns:csvColumns,issuer:'패턴 카드',jevSuggestions:false});
  await dialog.locator('.draft').getByLabel('시간',{exact:true}).fill(purchase.time);
  expect(await registerDrafts(onPhone)).toBe('saved');

  await openTab(onPhone,'분류 확인');
  const page=onPhone.page();
  const row=transactionRow(page,purchase.merchant);
  await expect(row).toContainText('비슷한 금액·시간대의 공통 패턴 제안: 카페. 가맹점·구매 품목을 확인한 결과는 아니에요.');
  const category=page.getByRole('combobox',{name:`${purchase.merchant} 분류`,exact:true});
  await expect(category).toHaveValue('기타');
  await onPhone.press(row.getByRole('button',{name:'카페 제안 선택',exact:true}));
  await expect(category).toHaveValue('카페');
  await onPhone.press(page.getByRole('button',{name:`${purchase.merchant} 확인`,exact:true}));
  await expect(page.getByRole('heading',{name:'모두 확인했어요',exact:true})).toBeVisible();

  await openTab(onPhone,'소비 내역');
  await expect(transactionRow(page,purchase.merchant).locator('.category-tag')).toHaveText('카페');
});
